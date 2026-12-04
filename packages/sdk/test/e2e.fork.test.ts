import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { paymentMiddlewareFromHTTPServer, x402HTTPResourceServer } from "@x402/hono";
import { Hono } from "hono";
import {
  type Abi,
  type Address,
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  type Hex,
  http,
  type LocalAccount,
  type PublicClient,
  parseAbi,
  publicActions,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { celo } from "viem/chains";
import { describe, expect, it } from "vitest";
import {
  builderSuffix,
  CONFAM_BUILDER_CODE,
  celoAddresses,
  celoTokens,
  createBuyer,
  createFacilitator,
  createSeller,
  ensurePayoutAccount,
  erc20Abi,
  localFacilitatorClient,
  parseRateWad,
  SettlementAgent,
  uniswapV3Venue,
  venueRegistryAbi,
  viemDepositSender,
} from "../src";

/**
 * The whole product on a fork of Celo mainnet: the deployed x402 reference contract, real USD₮ and
 * cNGN, a real Uniswap pool, and the official x402 client, server and facilitator code.
 *
 * Start a fork and point the test at it:
 *   anvil --fork-url https://forno.celo.org --port 8599
 *   CONFAM_FORK_RPC=http://127.0.0.1:8599 pnpm --filter @confam/sdk run test:fork
 */
const RPC = process.env.CONFAM_FORK_RPC;
const USDT_HOLDER: Address = "0x5754284f345afc66a98fbB0a0Afe71e0F007B949";
const TAG = builderSuffix(CONFAM_BUILDER_CODE);
const USDT = celoTokens.USDT.address;
const CNGN = celoTokens.cNGN.address;
const PRICE = 250_000n; // 0.25 USD₮ per request
const TAB = 2_000_000n; // 2 USD₮ tab

const artifact = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`../../../contracts/out/${name}.sol/${name}.json`, import.meta.url), "utf8"),
  ) as {
    abi: Abi;
    bytecode: { object: Hex };
  };

describe.skipIf(!RPC)("a tab on a fork of Celo mainnet", () => {
  it("opens from the wallet, pays per request with vouchers, and pays the seller in cNGN", {
    timeout: 180_000,
  }, async () => {
    const chain = { ...celo, rpcUrls: { default: { http: [RPC as string] } } };
    const publicClient = createPublicClient({ chain, transport: http(RPC) }) as PublicClient;
    const walletFor = (account: LocalAccount) =>
      createWalletClient({ account, chain, transport: http(RPC) }).extend(publicActions);
    // biome-ignore lint/suspicious/noExplicitAny: anvil-only RPC methods are not in viem's public types.
    const rpc = (method: string, params: unknown[]) => (publicClient as any).request({ method, params });

    // Fresh keys. Well-known test addresses carry EIP-7702 delegations on Celo mainnet.
    const fresh = () => privateKeyToAccount(generatePrivateKey());
    const [deployer, facilitatorKey, buyer, voucherSigner, sellerOwner, operator] = [
      fresh(),
      fresh(),
      fresh(),
      fresh(),
      fresh(),
      fresh(),
    ];
    const sellerWallet = fresh().address;

    for (const account of [deployer, facilitatorKey, buyer, sellerOwner, operator]) {
      await rpc("anvil_setBalance", [account.address, "0x56BC75E2D63100000"]);
    }
    await rpc("anvil_setBalance", [USDT_HOLDER, "0x56BC75E2D63100000"]);
    await rpc("anvil_impersonateAccount", [USDT_HOLDER]);
    const funding = await rpc("eth_sendTransaction", [
      {
        from: USDT_HOLDER,
        to: USDT,
        data: encodeFunctionData({
          abi: parseAbi(["function transfer(address,uint256)"]),
          functionName: "transfer",
          args: [buyer.address, 20_000_000n],
        }),
      },
    ]);
    await publicClient.waitForTransactionReceipt({ hash: funding });

    // --- Confam's contracts, deployed to the fork from the Foundry build output.
    const deployerWallet = walletFor(deployer);
    const deploy = async (name: string, args: unknown[]) => {
      const { abi, bytecode } = artifact(name);
      const hash = await deployerWallet.deployContract({ abi, bytecode: bytecode.object, args });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      return receipt.contractAddress as Address;
    };
    const venueRegistry = await deploy("VenueRegistry", [deployer.address]);
    const payoutAccountFactory = await deploy("PayoutAccountFactory", [venueRegistry]);
    const walletDepositCollector = await deploy("WalletDepositCollector", [celoAddresses.settlement]);
    const allow = await deployerWallet.writeContract({
      address: venueRegistry,
      abi: venueRegistryAbi,
      functionName: "setVenue",
      args: [celoAddresses.uniswapRouter, celoAddresses.uniswapRouter, true],
    });
    await publicClient.waitForTransactionReceipt({ hash: allow });

    // --- Seller: payout account, facilitator, paid API.
    const payoutAccount = await ensurePayoutAccount({
      publicClient,
      walletClient: walletFor(sellerOwner),
      factory: payoutAccountFactory,
      config: {
        owner: sellerOwner.address,
        operator: operator.address,
        recipient: sellerWallet,
        payoutToken: CNGN,
        minRateWad: parseRateWad("1300"),
      },
      dataSuffix: TAG,
    });
    expect(payoutAccount.created).toBe(true);

    const facilitator = localFacilitatorClient(
      createFacilitator({ account: facilitatorKey, chain, rpcUrl: RPC as string, dataSuffix: TAG }),
    );
    const seller = await createSeller({
      payoutAccount: payoutAccount.address,
      operator,
      facilitator,
      publicClient,
      token: celoTokens.USDT,
    });

    const httpServer = new x402HTTPResourceServer(seller.resourceServer, {
      "GET /rate": {
        accepts: [seller.accept(PRICE)],
        description: "Spot naira rate",
        mimeType: "application/json",
      },
    });
    await httpServer.initialize();
    const app = new Hono();
    app.use(paymentMiddlewareFromHTTPServer(httpServer, undefined, undefined, false));
    app.get("/rate", (c) => c.json({ pair: "USDT/NGN", rate: 1447.36 }));
    const server = serve({ fetch: app.fetch, port: 0 });
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/rate`;

    try {
      // --- Buyer: one wallet deposit, then vouchers.
      const deposits: { amount: bigint; hash: Hex }[] = [];
      const buyerKit = createBuyer({
        payer: buyer,
        voucherSigner,
        publicClient,
        sender: viemDepositSender({ walletClient: walletFor(buyer), publicClient, dataSuffix: TAG }),
        collector: walletDepositCollector,
        tabSize: TAB,
        onDeposit: (event) => deposits.push(event),
      });

      const unpaid = await fetch(url);
      expect(unpaid.status).toBe(402);

      for (let request = 1; request <= 6; request++) {
        const response = await buyerKit.fetch(url);
        expect(response.status, `request ${request}`).toBe(200);
        expect(await response.json()).toEqual({ pair: "USDT/NGN", rate: 1447.36 });
      }
      expect(deposits.map((d) => d.amount)).toEqual([TAB]);
      const depositTx = await publicClient.getTransaction({ hash: (deposits[0] as { hash: Hex }).hash });
      expect(depositTx.from.toLowerCase()).toBe(buyer.address.toLowerCase());
      expect(depositTx.input.endsWith(TAG.slice(2)), "the wallet's deposit carries the attribution tag").toBe(
        true,
      );

      // --- Seller's settlement agent: claim, settle, convert, pay out.
      const agent = new SettlementAgent({
        channelManager: seller.channelManager,
        payoutAccount: payoutAccount.address,
        publicClient,
        operatorWallet: walletFor(operator),
        tokenIn: USDT,
        venues: [
          uniswapV3Venue({
            publicClient,
            router: celoAddresses.uniswapRouter,
            quoter: celoAddresses.uniswapQuoter,
            fee: 100,
          }),
        ],
        dataSuffix: TAG,
      });

      const report = await agent.tick();

      expect(report.warnings).toEqual([]);
      expect(report.claims).toHaveLength(1);
      expect(report.balance).toBe(6n * PRICE);
      expect(report.plan.action).toBe("convert");
      const payout = report.payout;
      if (!payout) throw new Error("expected a payout");
      expect(payout.spent).toBe(6n * PRICE);
      expect(payout.recipient).toBe(sellerWallet);
      expect(payout.rateWad).toBeGreaterThanOrEqual(parseRateWad("1300"));
      const balance = (token: Address, owner: Address) =>
        publicClient.readContract({
          address: token,
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [owner],
        });
      expect(await balance(CNGN, sellerWallet)).toBe(payout.received);
      expect(await balance(USDT, payoutAccount.address)).toBe(0n);
      const payoutTx = await publicClient.getTransaction({ hash: payout.transaction });
      expect(payoutTx.input.endsWith(TAG.slice(2)), "the payout carries the attribution tag").toBe(true);

      // Nothing new was earned, so a second tick has nothing to do.
      const idle = await agent.tick();
      expect(idle.claims).toEqual([]);
      expect(idle.plan).toEqual({ action: "hold", reason: "empty" });

      // --- Buyer closes the tab and gets back what was not spent.
      const before = await balance(USDT, buyer.address);
      await buyerKit.closeTab(url);
      expect((await balance(USDT, buyer.address)) - before).toBe(TAB - 6n * PRICE);
    } finally {
      server.close();
    }
  });
});
