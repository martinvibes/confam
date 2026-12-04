import { type Address, getAddress, type Hex } from "viem";
import type { QuoteRequest, Venue, VenueCall, VenueQuote } from "./types";

const DEFAULT_BASE_URL = "https://api.textilecredit.com";
const CELO_CHAIN_ID = 42220;
/** Textile documents a worst case of about 70 seconds for a firm quote on a cold corridor. */
const DEFAULT_TIMEOUT_MS = 75_000;
/** Textile's minimum firm quote is one dollar of notional; USD₮ has 6 decimals. */
const ONE_DOLLAR = 1_000_000n;
const APPROVE_SELECTOR = "0x095ea7b3";

export interface TextileClientOptions {
  /** A live Textile API key. Needed for firm quotes, not for previews. */
  apiKey?: string;
  baseUrl?: string;
  chainId?: number;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

type AmountSide = { sellAmount: bigint; buyAmount?: never } | { buyAmount: bigint; sellAmount?: never };

export type TextilePreviewRequest = { sellToken: Address; buyToken: Address } & AmountSide;
export type TextileQuoteRequest = TextilePreviewRequest & {
  /** The account that will send the swap. It must hold the sell token when this request is made. */
  taker: Address;
};

export interface TextilePreview {
  sellAmount: bigint;
  buyAmount: bigint;
  feeAmount: bigint;
  /** Exactly what would leave the taker, fee included. */
  takerPays: bigint;
  availableSellAmount?: bigint;
}

export interface TextileQuote {
  rfqId: string;
  taker: Address;
  sellAmount: bigint;
  buyAmount: bigint;
  feeAmount: bigint;
  /** Exactly what leaves the taker, fee included. */
  takerPays: bigint;
  /** After this the quote may no longer be accepted. */
  expiresAt: Date;
  /** After this the signed order reverts onchain. */
  orderDeadline: Date;
  /** The swap, ready to pass to `PayoutAccount.payout`. */
  call: VenueCall;
}

export type TextileQuoteResult =
  | { status: "quoted"; quote: TextileQuote }
  | { status: "no_quote"; reason: string; availableSellAmount?: bigint };

/** An error response from Textile's API. */
export class TextileError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly reason?: string,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = "TextileError";
  }
}

/**
 * Client for Textile FX's RFQ API.
 *
 * Textile is a request-for-quote market: makers sign an order that only the named taker can fill.
 * A `PayoutAccount` is that taker. The firm quote's `transactions.swap` is passed to
 * `PayoutAccount.payout`, which approves, fills and checks the result onchain. Nothing in the
 * response is trusted by the contract.
 */
export class TextileClient {
  private readonly apiKey?: string;
  private readonly baseUrl: string;
  private readonly chainId: number;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: TextileClientOptions = {}) {
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, "");
    this.chainId = options.chainId ?? CELO_CHAIN_ID;
    this.fetchImpl = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  /** An indicative price. Free, needs no key, reserves nothing. Null when the market cannot quote. */
  async preview(request: TextilePreviewRequest): Promise<TextilePreview | null> {
    const data = await this.post("/v2/rfq/preview", this.body(request), false);
    if (data.status !== "preview") return null;
    return {
      sellAmount: BigInt(data.sellAmount),
      buyAmount: BigInt(data.buyAmount),
      feeAmount: BigInt(data.feeAmount),
      takerPays: BigInt(data.takerPays),
      ...(data.availableSellAmount !== undefined && {
        availableSellAmount: BigInt(data.availableSellAmount),
      }),
    };
  }

  /** A firm, executable quote for `taker`. Holds maker inventory for about a minute. */
  async requestQuote(request: TextileQuoteRequest): Promise<TextileQuoteResult> {
    const body = { ...this.body(request), taker: request.taker };
    if (!this.apiKey) throw new Error("A Textile API key is required to request a firm quote");

    const data = await this.post("/v2/rfq/request", body, true);
    if (data.status !== "quoted") {
      return {
        status: "no_quote",
        reason: String(data.reason ?? data.status),
        ...(data.availableSellAmount !== undefined && {
          availableSellAmount: BigInt(data.availableSellAmount),
        }),
      };
    }

    const { quote, transactions } = data;
    return {
      status: "quoted",
      quote: {
        rfqId: data.rfqId,
        taker: getAddress(quote.taker),
        sellAmount: BigInt(quote.sellAmount),
        buyAmount: BigInt(quote.buyAmount),
        feeAmount: BigInt(quote.feeAmount),
        takerPays: BigInt(quote.takerPays),
        expiresAt: new Date(quote.expiresAt),
        orderDeadline: new Date(quote.orderDeadline),
        call: {
          target: getAddress(transactions.swap.to),
          spender: spenderOf(quote, transactions),
          data: transactions.swap.data as Hex,
        },
      },
    };
  }

  private body(request: TextilePreviewRequest): Record<string, unknown> {
    const hasSell = request.sellAmount !== undefined;
    const hasBuy = request.buyAmount !== undefined;
    if (hasSell === hasBuy) throw new Error("Provide exactly one of sellAmount and buyAmount");
    return {
      chainId: this.chainId,
      sellToken: request.sellToken,
      buyToken: request.buyToken,
      ...(hasSell ? { sellAmount: String(request.sellAmount) } : { buyAmount: String(request.buyAmount) }),
    };
  }

  // biome-ignore lint/suspicious/noExplicitAny: the response is validated field by field by the callers.
  private async post(path: string, body: unknown, authenticated: boolean): Promise<any> {
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(authenticated && this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    const payload = await response.json().catch(() => undefined);
    if (!response.ok || !payload?.data) {
      const error = payload?.error;
      throw new TextileError(
        error?.message ?? `Textile responded with HTTP ${response.status}`,
        response.status,
        error?.code ?? "unknown",
        error?.details?.reason,
        error?.request_id,
      );
    }
    return payload.data;
  }
}

/**
 * The address Textile wants approved for the sell token.
 *
 * It is the reactor for most quotes and the vault order executor when a quote fills from an operator
 * vault. Textile's approval transaction always names it, so it is read from there.
 */
// biome-ignore lint/suspicious/noExplicitAny: raw API objects.
function spenderOf(quote: any, transactions: any): Address {
  if (typeof quote.spender === "string") return getAddress(quote.spender);
  const approval: unknown = transactions.approval?.data;
  if (typeof approval === "string" && approval.startsWith(APPROVE_SELECTOR) && approval.length >= 74) {
    return getAddress(`0x${approval.slice(34, 74)}`);
  }
  return getAddress(transactions.swap.to);
}

export interface TextileVenueOptions {
  client: TextileClient;
  /** Smallest amount to ask a firm quote for. Defaults to Textile's one-dollar minimum. */
  minimumIn?: bigint;
}

/** Textile FX as a payout venue. Quotes are exact-input: the whole `amountIn` is sold. */
export function textileVenue({ client, minimumIn = ONE_DOLLAR }: TextileVenueOptions): Venue {
  return {
    name: "textile",
    minimumIn,
    async quote({ tokenIn, tokenOut, amountIn, taker }: QuoteRequest): Promise<VenueQuote | null> {
      let result: TextileQuoteResult;
      try {
        result = await client.requestQuote({
          sellToken: tokenIn,
          buyToken: tokenOut,
          sellAmount: amountIn,
          taker,
        });
      } catch (error) {
        // Textile has no corridor for this pair (for example USDC to cNGN on Celo). Another venue may.
        if (error instanceof TextileError && error.code === "invalid_request") return null;
        throw error;
      }
      if (result.status !== "quoted") return null;
      const { quote } = result;
      return {
        venue: "textile",
        amountIn: quote.takerPays,
        amountOut: quote.buyAmount,
        // A Textile order pays a fixed amount, so the quoted amount is also the least to accept.
        minOut: quote.buyAmount,
        call: quote.call,
        expiresAt: quote.expiresAt,
      };
    },
  };
}
