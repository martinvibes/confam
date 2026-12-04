import { x402Facilitator } from "@x402/core/facilitator";
import type { FacilitatorClient } from "@x402/core/server";
import type { Network, PaymentPayload, PaymentRequirements, SupportedResponse } from "@x402/core/types";
import { toFacilitatorEvmSigner } from "@x402/evm";
import { BatchSettlementEvmScheme } from "@x402/evm/batch-settlement/facilitator";
import { Hono } from "hono";
import {
  type Chain,
  createWalletClient,
  type Hex,
  http,
  type LocalAccount,
  publicActions,
  type Transport,
} from "viem";
import { CELO_NETWORK } from "./celo";

export interface FacilitatorOptions {
  /** The key that submits claim, settle and refund transactions and pays their gas. */
  account: LocalAccount;
  chain: Chain;
  rpcUrl: string;
  /**
   * The transport to reach the chain through. Defaults to plain HTTP to `rpcUrl`. On a public,
   * load-balanced endpoint pass the seller's shared `readYourWritesHttp` transport.
   */
  transport?: Transport;
  network?: Network;
  /** ERC-8021 attribution suffix appended to every transaction the facilitator sends. */
  dataSuffix?: Hex;
}

/**
 * An x402 facilitator that offers the `batch-settlement` scheme on Celo.
 *
 * Celo's hosted facilitator offers `exact` and `upto` only. This one uses the official scheme
 * implementation unchanged and adds two things: Celo configuration, and an attribution suffix on
 * the transactions it sends, which a hosted facilitator's settlements do not carry.
 *
 * In this setup the facilitator never holds funds or signs on a seller's behalf. It verifies
 * vouchers and relays transactions that the seller's own key has authorized.
 */
export function createFacilitator(options: FacilitatorOptions): x402Facilitator {
  const { account, chain, rpcUrl, dataSuffix } = options;
  const transport = options.transport ?? http(rpcUrl);
  const client = createWalletClient({ account, chain, transport }).extend(publicActions);

  const signer = toFacilitatorEvmSigner({
    address: account.address,
    getCode: (args) => client.getCode(args),
    readContract: (args) =>
      // biome-ignore lint/suspicious/noExplicitAny: the scheme passes loosely typed ABI fragments.
      client.readContract({ ...args, args: args.args ?? [] } as any),
    // biome-ignore lint/suspicious/noExplicitAny: as above.
    verifyTypedData: (args) => client.verifyTypedData(args as any),
    writeContract: (args) =>
      // The scheme supplies its own suffix when it has claim metadata to attest; otherwise use ours.
      // biome-ignore lint/suspicious/noExplicitAny: as above.
      client.writeContract({ ...args, dataSuffix: args.dataSuffix ?? dataSuffix } as any),
    sendTransaction: (args) => client.sendTransaction(args),
    waitForTransactionReceipt: (args) => client.waitForTransactionReceipt(args),
  });

  const facilitator = new x402Facilitator();
  facilitator.register(options.network ?? CELO_NETWORK, new BatchSettlementEvmScheme(signer));
  return facilitator;
}

/** Lets a seller's server use a facilitator in the same process, with no HTTP hop. */
export function localFacilitatorClient(facilitator: x402Facilitator): FacilitatorClient {
  return {
    verify: (payload, requirements) => facilitator.verify(payload, requirements),
    settle: (payload, requirements) => facilitator.settle(payload, requirements),
    getSupported: async () => facilitator.getSupported() as SupportedResponse,
  };
}

/**
 * The standard x402 facilitator HTTP interface (`/verify`, `/settle`, `/supported`) as a Hono app,
 * so any seller on Celo can point the official SDK's `HTTPFacilitatorClient` at it.
 */
export function facilitatorApp(facilitator: x402Facilitator): Hono {
  const app = new Hono();

  app.get("/supported", (c) => c.json(facilitator.getSupported()));
  app.get("/health", (c) => c.json({ ok: true }));

  const handle =
    (run: (payload: PaymentPayload, requirements: PaymentRequirements) => Promise<unknown>) =>
    // biome-ignore lint/suspicious/noExplicitAny: Hono's context type is not needed here.
    async (c: any) => {
      const body = await c.req.json().catch(() => undefined);
      if (!body?.paymentPayload || !body?.paymentRequirements) {
        return c.json({ error: "Missing paymentPayload or paymentRequirements" }, 400);
      }
      try {
        return c.json(await run(body.paymentPayload, body.paymentRequirements));
      } catch (error) {
        return c.json({ error: error instanceof Error ? error.message : "Unknown error" }, 500);
      }
    };

  app.post(
    "/verify",
    handle((payload, requirements) => facilitator.verify(payload, requirements)),
  );
  app.post(
    "/settle",
    handle((payload, requirements) => facilitator.settle(payload, requirements)),
  );
  return app;
}
