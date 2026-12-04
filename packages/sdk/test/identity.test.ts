import {
  type Address,
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionData,
  type Hash,
  type Hex,
  type PublicClient,
  type WalletClient,
} from "viem";
import { describe, expect, it, vi } from "vitest";
import { celoAddresses } from "../src/celo";
import { agentRegistration, identityRegistryAbi, registerAgent } from "../src/identity";

const REGISTRY = celoAddresses.identityRegistry;
const AGENT: Address = "0x00000000000000000000000000000000000000a5";
const HASH: Hash = `0x${"cd".repeat(32)}`;
const URI = "https://example.org/agent.json";
const TAG: Hex = "0x1234";

function clients(options: { mined?: "success" | "reverted"; logs?: boolean } = {}) {
  const registered = {
    address: REGISTRY,
    topics: encodeEventTopics({
      abi: identityRegistryAbi,
      eventName: "Registered",
      args: { agentId: 4711n, owner: AGENT },
    }),
    data: encodeAbiParameters([{ type: "string" }], [URI]),
  };
  const writeContract = vi.fn(async (_request: unknown) => HASH);
  const publicClient = {
    waitForTransactionReceipt: async () => ({
      status: options.mined ?? "success",
      logs: options.logs === false ? [] : [registered],
    }),
  } as unknown as PublicClient;
  const walletClient = {
    account: { address: AGENT },
    chain: undefined,
    writeContract,
  } as unknown as WalletClient;
  return { publicClient, walletClient, writeContract };
}

describe("agentRegistration", () => {
  const input = {
    name: "Confam settlement agent",
    description: "Settles tabs.",
    image: "https://example.org/agent.png",
    services: [{ name: "web", endpoint: "https://example.org" }],
  };

  it("builds the ERC-8004 registration file", () => {
    expect(agentRegistration({ ...input, agentId: 4711n })).toEqual({
      type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
      ...input,
      x402Support: true,
      active: true,
      registrations: [{ agentId: 4711, agentRegistry: `eip155:42220:${REGISTRY}` }],
      supportedTrust: ["reputation"],
    });
  });

  it("lists no registration before the agent has an id", () => {
    expect(agentRegistration(input).registrations).toEqual([]);
  });
});

describe("registerAgent", () => {
  it("registers the agent's address file and returns the id the registry assigned", async () => {
    const { publicClient, walletClient, writeContract } = clients();

    const result = await registerAgent({ publicClient, walletClient, agentURI: URI, dataSuffix: TAG });

    expect(result).toEqual({ agentId: 4711n, hash: HASH });
    const request = writeContract.mock.calls[0]?.[0] as {
      address: Address;
      abi: typeof identityRegistryAbi;
      functionName: "register";
      args: [string];
      dataSuffix: Hex;
    };
    expect(request.address).toBe(REGISTRY);
    expect(request.dataSuffix).toBe(TAG);
    // The call is the one-argument `register(string)`, not one of its overloads.
    const data = encodeFunctionData({
      abi: request.abi,
      functionName: request.functionName,
      args: request.args,
    });
    expect(decodeFunctionData({ abi: identityRegistryAbi, data })).toEqual({
      functionName: "register",
      args: [URI],
    });
    expect(data.slice(0, 10)).toBe("0xf2c298be");
  });

  it("stops when the registration reverts", async () => {
    const { publicClient, walletClient } = clients({ mined: "reverted" });
    await expect(registerAgent({ publicClient, walletClient, agentURI: URI })).rejects.toThrow(/reverted/);
  });

  it("stops when the registry assigned no id", async () => {
    const { publicClient, walletClient } = clients({ logs: false });
    await expect(registerAgent({ publicClient, walletClient, agentURI: URI })).rejects.toThrow(
      /no agent id/i,
    );
  });
});
