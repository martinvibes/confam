/**
 * Registers the settlement agent's wallet on the ERC-8004 identity registry, once.
 *
 *   pnpm --filter @confam/demo register
 *
 * The registration file is published from this repository, so the address it is registered under
 * resolves before the site has a public one. Running it again only rewrites that file, for example
 * after setting `SITE_URL`; an agent that is already registered is never registered twice.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { agentRegistration, celoAddresses, identityRegistryAbi, registerAgent } from "@confam/sdk";
import { deploymentsPath, operator, publicClient, RPC, record, TAG, walletFor } from "./context";

const REPOSITORY = "https://github.com/martinvibes/confam";
const PUBLISHED = "https://raw.githubusercontent.com/martinvibes/confam/main/apps/web/public";
/** Where the agent's seller takes x402 payments. Its `/info` says what it sells and in which tokens. */
const SELLER = (process.env.SELLER_URL ?? "https://confam-seller-production.up.railway.app").replace(
  /\/$/,
  "",
);
const REGISTRATION_FILE = fileURLToPath(
  new URL("../../web/public/.well-known/agent-registration.json", import.meta.url),
);

interface AgentRecord {
  chainId: number;
  registry: string;
  agentId: number;
  owner: string;
  agentURI: string;
  transaction: string;
  registeredAt: string;
}

async function main() {
  const chainId = await publicClient.getChainId();
  const registry = celoAddresses.identityRegistry;
  const recordPath = deploymentsPath("CONFAM_AGENT", "agent.json");
  console.log(`Chain ${chainId} at ${RPC}\nAgent wallet ${operator.address}\n`);

  let agent: AgentRecord | undefined = existsSync(recordPath)
    ? (JSON.parse(readFileSync(recordPath, "utf8")) as AgentRecord)
    : undefined;

  if (agent) {
    console.log(`Already registered as agent ${agent.agentId}.`);
  } else {
    const agentURI = process.env.AGENT_URI ?? `${PUBLISHED}/.well-known/agent-registration.json`;
    console.log(`Registering with ${agentURI}`);
    const { agentId, hash } = await registerAgent({
      publicClient,
      walletClient: walletFor(operator),
      agentURI,
      dataSuffix: TAG,
    });
    record("register agent", hash);
    agent = {
      chainId,
      registry,
      agentId: Number(agentId),
      owner: operator.address,
      agentURI,
      transaction: hash,
      registeredAt: new Date().toISOString(),
    };
    writeFileSync(recordPath, `${JSON.stringify(agent, null, 2)}\n`);
    console.log(`Agent ${agent.agentId}. Record written to ${recordPath}`);
  }

  // The registry is the authority: read back who owns the id and where it points.
  const id = BigInt(agent.agentId);
  const [owner, uri] = await Promise.all([
    publicClient.readContract({
      address: registry,
      abi: identityRegistryAbi,
      functionName: "ownerOf",
      args: [id],
    }),
    publicClient.readContract({
      address: registry,
      abi: identityRegistryAbi,
      functionName: "tokenURI",
      args: [id],
    }),
  ]);
  if (owner.toLowerCase() !== operator.address.toLowerCase()) {
    throw new Error(
      `Agent ${agent.agentId} belongs to ${owner}, not to the agent wallet ${operator.address}.`,
    );
  }
  console.log(`Onchain: agent ${agent.agentId} is owned by ${owner} and points to ${uri}`);

  const site = process.env.SITE_URL;
  const registration = agentRegistration({
    name: "Confam settlement agent",
    description:
      "Settles x402 batch-settlement tabs for sellers on Celo. It claims what a buyer's signed vouchers prove, collects it into the seller's payout account, swaps other dollar stablecoins to USDT when it has to, and sells the USDT for the seller's own currency on Textile FX, never below the floor the seller set. It holds no funds of its own: the contracts only let it move a seller's earnings to that seller's recipient.",
    image: `${PUBLISHED}/agent.png`,
    services: [
      { name: "web", endpoint: site ?? REPOSITORY },
      { name: "x402", endpoint: `${SELLER}/info` },
      ...(site ? [{ name: "source", endpoint: REPOSITORY }] : []),
    ],
    agentId: id,
    chainId,
  });
  mkdirSync(dirname(REGISTRATION_FILE), { recursive: true });
  writeFileSync(REGISTRATION_FILE, `${JSON.stringify(registration, null, 2)}\n`);
  console.log(
    `Registration file written to ${REGISTRATION_FILE}. Commit and push it so the address above resolves.`,
  );
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(
      `\nStopped: ${error instanceof Error ? error.message.split("\n").slice(0, 6).join("\n") : error}`,
    );
    process.exit(1);
  },
);
