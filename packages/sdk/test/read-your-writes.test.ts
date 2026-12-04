import { celo } from "viem/chains";
import { describe, expect, it } from "vitest";
import { readYourWritesHttp } from "../src/read-your-writes";

interface Call {
  id: number;
  method: string;
  params?: unknown[];
}
type Answer = { result: unknown } | { error: { code: number; message: string; data?: string } };

const RECEIPT_BLOCK = 100;
const hex = (n: number) => `0x${n.toString(16)}`;

/**
 * A fake load-balanced endpoint. Each HTTP request is answered by one node, whose head is the next
 * entry of `heads`; the last entry repeats. A node that has not reached the receipt's block still
 * reports the state from before the transaction.
 */
function endpoint(
  heads: number[],
  read: (fresh: boolean) => Answer = (fresh) => ({ result: fresh ? "0x01" : "0x00" }),
) {
  const requests: Call[][] = [];
  let served = 0;
  const fetch = async (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const body = JSON.parse(String(init?.body));
    const calls: Call[] = Array.isArray(body) ? body : [body];
    requests.push(calls);
    const head = heads[Math.min(served++, heads.length - 1)] ?? 0;
    const answers = calls.map((call) => {
      const answer: Answer =
        call.method === "eth_blockNumber"
          ? { result: hex(head) }
          : call.method === "eth_getTransactionReceipt"
            ? { result: head >= RECEIPT_BLOCK ? { blockNumber: hex(RECEIPT_BLOCK), status: "0x1" } : null }
            : call.method === "eth_sendRawTransaction"
              ? { result: "0xhash" }
              : read(head >= RECEIPT_BLOCK);
      return { jsonrpc: "2.0", id: call.id, ...answer };
    });
    return new Response(JSON.stringify(Array.isArray(body) ? answers : answers[0]), {
      headers: { "content-type": "application/json" },
    });
  };
  return { fetch, requests, methods: () => requests.map((calls) => calls.map((call) => call.method)) };
}

const connect = (fetch: typeof globalThis.fetch, timeoutMs = 2_000) =>
  readYourWritesHttp("https://rpc.example", { fetch, retryDelayMs: 0, timeoutMs })({
    chain: celo,
    retryCount: 0,
  });
const READ = {
  method: "eth_call",
  params: [{ to: "0x00000000000000000000000000000000000000aa", data: "0x" }, "latest"],
};
const RECEIPT = { method: "eth_getTransactionReceipt", params: ["0xhash"] };

describe("readYourWritesHttp", () => {
  it("sends a read as it is while no transaction of ours has been seen", async () => {
    const node = endpoint([RECEIPT_BLOCK - 5]);
    const transport = connect(node.fetch);

    expect(await transport.request(READ)).toBe("0x00");
    expect(node.methods()).toEqual([["eth_call"]]);
  });

  it("retries a read until the node answering it has reached our receipt's block", async () => {
    // The receipt comes from a node at block 100. The next two answers come from nodes still behind.
    const node = endpoint([RECEIPT_BLOCK, RECEIPT_BLOCK - 2, RECEIPT_BLOCK - 1, RECEIPT_BLOCK]);
    const transport = connect(node.fetch);

    await transport.request(RECEIPT);

    expect(await transport.request(READ)).toBe("0x01");
    expect(node.requests).toHaveLength(4);
  });

  it("asks for the head and the read in one request, so the same node answers both", async () => {
    const node = endpoint([RECEIPT_BLOCK]);
    const transport = connect(node.fetch);

    await transport.request(RECEIPT);
    await transport.request(READ);

    expect(node.methods()[1]).toEqual(["eth_blockNumber", "eth_call"]);
    expect(node.requests[1]?.[1]?.params).toEqual(READ.params);
  });

  it("accepts an answer from a node that is past our block", async () => {
    const node = endpoint([RECEIPT_BLOCK, RECEIPT_BLOCK + 7]);
    const transport = connect(node.fetch);

    await transport.request(RECEIPT);

    expect(await transport.request(READ)).toBe("0x01");
    expect(node.requests).toHaveLength(2);
  });

  it("covers the reads a transaction is built from: nonce, gas estimate, balance, code", async () => {
    const node = endpoint([RECEIPT_BLOCK]);
    const transport = connect(node.fetch);
    await transport.request(RECEIPT);

    for (const method of ["eth_getTransactionCount", "eth_estimateGas", "eth_getBalance", "eth_getCode"]) {
      await transport.request({ method, params: [] });
    }

    expect(node.methods().slice(1)).toEqual([
      ["eth_blockNumber", "eth_getTransactionCount"],
      ["eth_blockNumber", "eth_estimateGas"],
      ["eth_blockNumber", "eth_getBalance"],
      ["eth_blockNumber", "eth_getCode"],
    ]);
  });

  it("does not hold back sending a transaction or looking up a receipt", async () => {
    const node = endpoint([RECEIPT_BLOCK, RECEIPT_BLOCK - 3]);
    const transport = connect(node.fetch);
    await transport.request(RECEIPT);

    expect(await transport.request({ method: "eth_sendRawTransaction", params: ["0x02"] })).toBe("0xhash");
    expect(node.methods()[1]).toEqual(["eth_sendRawTransaction"]);
  });

  it("ignores a receipt that is not there yet", async () => {
    const node = endpoint([RECEIPT_BLOCK - 1]);
    const transport = connect(node.fetch);

    expect(await transport.request(RECEIPT)).toBeNull();
    await transport.request(READ);

    expect(node.methods()[1]).toEqual(["eth_call"]);
  });

  it("fails with a clear error when no node catches up in time", async () => {
    const node = endpoint([RECEIPT_BLOCK, RECEIPT_BLOCK - 1]);
    const transport = connect(node.fetch, 30);
    await transport.request(RECEIPT);

    await expect(transport.request(READ)).rejects.toThrow(/behind block 100/);
  });

  it("reports a revert on the read with its data, as the plain transport does", async () => {
    const revert = { code: 3, message: "execution reverted", data: "0x8baa579f" };
    const node = endpoint([RECEIPT_BLOCK], () => ({ error: revert }));
    const transport = connect(node.fetch);
    await transport.request(RECEIPT);

    await expect(transport.request(READ)).rejects.toMatchObject({ code: 3, data: "0x8baa579f" });
    expect(node.requests).toHaveLength(2);
  });
});
