import {
  type Address,
  type Hash,
  type Hex,
  type PublicClient,
  parseAbi,
  parseEventLogs,
  type WalletClient,
} from "viem";
import { CELO_CHAIN_ID, celoAddresses } from "./celo";

/**
 * ERC-8004 identity: how an agent is found, and how the work its wallet does is attributed to it.
 *
 * The registry is an ERC-721. Registering mints the agent an id and points it at a registration file
 * that says what the agent is and where to reach it.
 */
export const identityRegistryAbi = parseAbi([
  "function register(string agentURI) returns (uint256 agentId)",
  "function setAgentURI(uint256 agentId, string newURI)",
  "function tokenURI(uint256 agentId) view returns (string)",
  "function ownerOf(uint256 agentId) view returns (address)",
  "function balanceOf(address owner) view returns (uint256)",
  "function getAgentWallet(uint256 agentId) view returns (address)",
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)",
]);

export interface AgentService {
  /** What kind of endpoint this is, for example `web`, `A2A` or `MCP`. */
  name: string;
  endpoint: string;
  version?: string;
}

/** The registration file an agent's URI resolves to, as ERC-8004 lays it out. */
export interface AgentRegistration {
  type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1";
  name: string;
  description: string;
  image: string;
  services: AgentService[];
  x402Support: boolean;
  active: boolean;
  registrations: { agentId: number; agentRegistry: string }[];
  supportedTrust: string[];
}

export interface AgentRegistrationInput {
  name: string;
  description: string;
  image: string;
  services: AgentService[];
  /** The id the registry assigned. Leave it out for the file published before registering. */
  agentId?: bigint;
  registry?: Address;
  chainId?: number;
}

/** Builds the registration file for a Confam agent: it settles x402 payments and can be given feedback. */
export function agentRegistration(input: AgentRegistrationInput): AgentRegistration {
  const { agentId, registry = celoAddresses.identityRegistry, chainId = CELO_CHAIN_ID, ...described } = input;
  return {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    ...described,
    x402Support: true,
    active: true,
    registrations:
      agentId === undefined
        ? []
        : [{ agentId: Number(agentId), agentRegistry: `eip155:${chainId}:${registry}` }],
    supportedTrust: ["reputation"],
  };
}

export interface RegisterAgentOptions {
  publicClient: PublicClient;
  /** The agent's own wallet. Whoever sends the registration owns the identity. */
  walletClient: WalletClient;
  /** Where the registration file is published. Any URI the registry's readers can resolve. */
  agentURI: string;
  registry?: Address;
  dataSuffix?: Hex;
}

/** Registers the wallet as an agent and returns the id the registry assigned it. */
export async function registerAgent(options: RegisterAgentOptions): Promise<{ agentId: bigint; hash: Hash }> {
  const {
    publicClient,
    walletClient,
    agentURI,
    registry = celoAddresses.identityRegistry,
    dataSuffix,
  } = options;
  const account = walletClient.account;
  if (!account) throw new Error("The wallet client needs an account to register an agent");

  const hash = await walletClient.writeContract({
    account,
    chain: walletClient.chain,
    address: registry,
    abi: identityRegistryAbi,
    functionName: "register",
    args: [agentURI],
    dataSuffix,
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`Agent registration ${hash} reverted`);

  const [registered] = parseEventLogs({
    abi: identityRegistryAbi,
    eventName: "Registered",
    logs: receipt.logs,
  });
  if (!registered)
    throw new Error(`Agent registration ${hash} was mined, but the registry assigned no agent id`);
  return { agentId: registered.args.agentId, hash };
}
