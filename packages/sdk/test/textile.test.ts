import { describe, expect, it } from "vitest";
import { TextileClient, TextileError, textileVenue } from "../src/venues/textile";

const USDT = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e";
const CNGN = "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f";
const TAKER = "0x024FD46a0dbEEc97c9c5d630F75f1901f01F0DA5";
const REACTOR = "0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3";
const EXECUTOR = "0x01b006d5c687bde182aa36F542f1f014144742e2";

/** approve(spender, amount) calldata, as Textile returns in `transactions.approval`. */
const approveData = (spender: string) =>
  `0x095ea7b3${spender.slice(2).toLowerCase().padStart(64, "0")}${(1_500_000).toString(16).padStart(64, "0")}`;

const quoted = (overrides: { swapTo?: string; spender?: string } = {}) => ({
  data: {
    rfqId: "rfq_1",
    claimToken: "rfqc_1",
    status: "quoted",
    quote: {
      sellAmount: "1500000",
      buyAmount: "2168050158",
      feeAmount: "299",
      takerPays: "1500000",
      rateRay: "691728000141590820151126",
      expiresAt: "2026-12-04T12:00:27.000Z",
      orderDeadline: "2026-12-04T12:00:30.000Z",
      latestOrderDeadline: "2026-12-04T12:00:30.000Z",
      reactor: REACTOR,
      taker: TAKER,
    },
    transactions: {
      approval: { to: USDT, data: approveData(overrides.spender ?? REACTOR), value: "0", chainId: 42220 },
      swap: { to: overrides.swapTo ?? REACTOR, data: "0x0d7a16c3abcdef", value: "0", chainId: 42220 },
    },
  },
});

function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

describe("TextileClient", () => {
  it("previews without a key and returns amounts as bigints", async () => {
    const { fetchImpl, calls } = fakeFetch(200, {
      data: {
        status: "preview",
        sellAmount: "1500000",
        buyAmount: "2168050158",
        feeAmount: "299",
        takerPays: "1500000",
        availableSellAmount: "36148925095",
      },
    });
    const client = new TextileClient({ fetch: fetchImpl });

    const preview = await client.preview({ sellToken: USDT, buyToken: CNGN, sellAmount: 1_500_000n });

    expect(preview).toEqual({
      sellAmount: 1_500_000n,
      buyAmount: 2_168_050_158n,
      feeAmount: 299n,
      takerPays: 1_500_000n,
      availableSellAmount: 36_148_925_095n,
    });
    expect(calls[0]?.url).toBe("https://api.textilecredit.com/v2/rfq/preview");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      chainId: 42220,
      sellToken: USDT,
      buyToken: CNGN,
      sellAmount: "1500000",
    });
    expect(new Headers(calls[0]?.init.headers).has("authorization")).toBe(false);
  });

  it("returns null from preview when the market cannot quote", async () => {
    const { fetchImpl } = fakeFetch(200, { data: { status: "no_quote", reason: "no_makers_online" } });
    expect(
      await new TextileClient({ fetch: fetchImpl }).preview({
        sellToken: USDT,
        buyToken: CNGN,
        sellAmount: 1n,
      }),
    ).toBeNull();
  });

  it("requests a firm quote for a taker with the API key and returns a ready venue call", async () => {
    const { fetchImpl, calls } = fakeFetch(200, quoted());
    const client = new TextileClient({ apiKey: "tx_live_abc.secret", fetch: fetchImpl });

    const result = await client.requestQuote({
      sellToken: USDT,
      buyToken: CNGN,
      sellAmount: 1_500_000n,
      taker: TAKER,
    });

    expect(result.status).toBe("quoted");
    if (result.status !== "quoted") throw new Error("unreachable");
    expect(result.quote.takerPays).toBe(1_500_000n);
    expect(result.quote.buyAmount).toBe(2_168_050_158n);
    expect(result.quote.expiresAt).toEqual(new Date("2026-12-04T12:00:27.000Z"));
    expect(result.quote.call).toEqual({ target: REACTOR, spender: REACTOR, data: "0x0d7a16c3abcdef" });
    expect(calls[0]?.url).toBe("https://api.textilecredit.com/v2/rfq/request");
    expect(new Headers(calls[0]?.init.headers).get("authorization")).toBe("Bearer tx_live_abc.secret");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      chainId: 42220,
      sellToken: USDT,
      buyToken: CNGN,
      sellAmount: "1500000",
      taker: TAKER,
    });
  });

  it("reads the spender from the approval transaction, which differs for vault orders", async () => {
    const { fetchImpl } = fakeFetch(200, quoted({ swapTo: EXECUTOR, spender: EXECUTOR }));
    const result = await new TextileClient({ apiKey: "k", fetch: fetchImpl }).requestQuote({
      sellToken: USDT,
      buyToken: CNGN,
      sellAmount: 1_500_000n,
      taker: TAKER,
    });

    if (result.status !== "quoted") throw new Error("unreachable");
    expect(result.quote.call.target).toBe(EXECUTOR);
    expect(result.quote.call.spender).toBe(EXECUTOR);
  });

  it("supports exact-output requests", async () => {
    const { fetchImpl, calls } = fakeFetch(200, quoted());
    await new TextileClient({ apiKey: "k", fetch: fetchImpl }).requestQuote({
      sellToken: USDT,
      buyToken: CNGN,
      buyAmount: 1_600_000_000n,
      taker: TAKER,
    });
    expect(JSON.parse(String(calls[0]?.init.body))).toMatchObject({ buyAmount: "1600000000" });
    expect(JSON.parse(String(calls[0]?.init.body))).not.toHaveProperty("sellAmount");
  });

  it("reports no_quote as a result, not an error", async () => {
    const { fetchImpl } = fakeFetch(200, {
      data: {
        rfqId: "rfq_2",
        status: "no_quote",
        reason: "no_valid_quote",
        availableSellAmount: "800000000",
      },
    });
    const result = await new TextileClient({ apiKey: "k", fetch: fetchImpl }).requestQuote({
      sellToken: USDT,
      buyToken: CNGN,
      sellAmount: 1n,
      taker: TAKER,
    });
    expect(result).toEqual({
      status: "no_quote",
      reason: "no_valid_quote",
      availableSellAmount: 800_000_000n,
    });
  });

  it("raises a TextileError carrying the API's code and reason", async () => {
    const { fetchImpl } = fakeFetch(401, {
      error: {
        code: "unauthorized",
        message: "Sign the quote request",
        request_id: "req_1",
        details: { reason: "proof_of_control_required" },
      },
    });
    const promise = new TextileClient({ apiKey: "k", fetch: fetchImpl }).requestQuote({
      sellToken: USDT,
      buyToken: CNGN,
      sellAmount: 1n,
      taker: TAKER,
    });

    await expect(promise).rejects.toBeInstanceOf(TextileError);
    await expect(promise).rejects.toMatchObject({
      code: "unauthorized",
      reason: "proof_of_control_required",
      status: 401,
      requestId: "req_1",
    });
  });

  it("refuses a firm quote without an API key before calling the network", async () => {
    const { fetchImpl, calls } = fakeFetch(200, quoted());
    await expect(
      new TextileClient({ fetch: fetchImpl }).requestQuote({
        sellToken: USDT,
        buyToken: CNGN,
        sellAmount: 1n,
        taker: TAKER,
      }),
    ).rejects.toThrow(/API key/);
    expect(calls).toHaveLength(0);
  });

  it("as a venue, declines a pair Textile has no corridor for, so the agent can try another venue", async () => {
    const { fetchImpl } = fakeFetch(400, {
      error: { code: "invalid_request", message: "No RFQ corridor for this pair on chain 42220" },
    });
    const venue = textileVenue({ client: new TextileClient({ apiKey: "k", fetch: fetchImpl }) });

    expect(
      await venue.quote({
        tokenIn: "0xcebA9300f2b948710d2653dD7B07f33A8B32118C",
        tokenOut: CNGN,
        amountIn: 5_000_000n,
        taker: TAKER,
      }),
    ).toBeNull();
  });

  it("as a venue, still raises errors that are not about the pair", async () => {
    const { fetchImpl } = fakeFetch(401, { error: { code: "unauthorized", message: "bad key" } });
    const venue = textileVenue({ client: new TextileClient({ apiKey: "k", fetch: fetchImpl }) });

    await expect(
      venue.quote({ tokenIn: USDT, tokenOut: CNGN, amountIn: 5_000_000n, taker: TAKER }),
    ).rejects.toBeInstanceOf(TextileError);
  });

  it("requires exactly one of sellAmount and buyAmount", async () => {
    const { fetchImpl } = fakeFetch(200, quoted());
    const client = new TextileClient({ apiKey: "k", fetch: fetchImpl });
    await expect(
      client.requestQuote({ sellToken: USDT, buyToken: CNGN, taker: TAKER } as never),
    ).rejects.toThrow(/exactly one/);
    await expect(
      client.requestQuote({
        sellToken: USDT,
        buyToken: CNGN,
        taker: TAKER,
        sellAmount: 1n,
        buyAmount: 1n,
      } as never),
    ).rejects.toThrow(/exactly one/);
  });
});
