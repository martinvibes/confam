import { custom, RpcRequestError, type Transport } from "viem";
import { getHttpRpcClient } from "viem/utils";

export interface ReadYourWritesOptions {
  fetch?: typeof fetch;
  /** How long to wait before asking again when the node that answered was behind. */
  retryDelayMs?: number;
  /** How long to keep asking for a node that has caught up before giving up. */
  timeoutMs?: number;
}

/** Reads whose answer depends on the latest state, and so must not come from a node that is behind. */
const STATE_READS = new Set([
  "eth_call",
  "eth_estimateGas",
  "eth_getBalance",
  "eth_getCode",
  "eth_getLogs",
  "eth_getStorageAt",
  "eth_getTransactionCount",
]);

interface RpcAnswer {
  id?: number;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

/**
 * An HTTP transport on which a client can read its own writes.
 *
 * A public endpoint such as forno.celo.org spreads requests over several nodes, and at any moment
 * some of them are a few blocks behind the rest. A receipt can come from a node that has the block
 * while the next `eth_call` is answered by one that does not, and that answer is a correct answer
 * about the past. An agent that sends a claim and then asks what there is to collect is told
 * "nothing", and moves on.
 *
 * This transport remembers the latest block one of its own transactions landed in. From then on it
 * sends every state read in one batch with `eth_blockNumber`, so that one node answers both, and
 * asks again until that node has reached the remembered block.
 *
 * Clients share the guarantee by sharing the transport: create it once and pass it to each of them.
 */
export function readYourWritesHttp(url: string, options: ReadYourWritesOptions = {}): Transport {
  const { retryDelayMs = 200, timeoutMs = 20_000 } = options;
  const rpc = getHttpRpcClient(url, options.fetch ? { fetchFn: options.fetch } : {});
  /** The latest block that holds one of our own transactions. Zero until we have sent one. */
  let ownBlock = 0n;

  const unwrap = (answer: RpcAnswer | undefined, body: unknown) => {
    if (!answer) throw new Error(`The RPC at ${url} left a request unanswered`);
    if (answer.error) throw new RpcRequestError({ body: body as never, error: answer.error, url });
    return answer.result;
  };

  async function plain(body: { method: string; params?: unknown }) {
    const result = unwrap((await rpc.request({ body })) as RpcAnswer, body);
    if (body.method === "eth_getTransactionReceipt") {
      const block = (result as { blockNumber?: string } | null)?.blockNumber;
      if (block && BigInt(block) > ownBlock) ownBlock = BigInt(block);
    }
    return result;
  }

  async function fresh(body: { method: string; params?: unknown }) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const batch = [
        { id: 1, method: "eth_blockNumber" },
        { id: 2, ...body },
      ];
      const answers = (await rpc.request({ body: batch })) as unknown as RpcAnswer[];
      const head = answers.find((answer) => answer.id === 1);
      if (typeof head?.result === "string" && BigInt(head.result) >= ownBlock) {
        return unwrap(
          answers.find((answer) => answer.id === 2),
          body,
        );
      }
      if (Date.now() >= deadline) {
        throw new Error(
          `The RPC at ${url} is still answering from behind block ${ownBlock} after ${timeoutMs} ms`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    }
  }

  return custom({
    request: (body: { method: string; params?: unknown }) =>
      ownBlock > 0n && STATE_READS.has(body.method) ? fresh(body) : plain(body),
  });
}
