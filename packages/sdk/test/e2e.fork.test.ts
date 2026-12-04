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
  celoPaymentTokens,
  celoPayoutTokens,
  createBuyer,
  createFacilitator,
  createSeller,
  ensurePayoutAccount,
  erc20Abi,
  localFacilitatorClient,
  parseRateWad,
  routeFloorWad,
  SettlementAgent,
  uniswapV3Venue,
  venueRegistryAbi,
  viemDepositSender,
} from "../src";

/**
 * The whole product on a fork of Celo mainnet: the deployed x402 reference contract, real USD₮, USDC
 * and cNGN, real Uniswap pools, and the official x402 client, server and facilitator code.
 *
 * Start a fork and point the test at it:
 *   anvil --fork-url https://forno.celo.org --port 8599
 *   CONFAM_FORK_RPC=http://127.0.0.1:8599 pnpm --filter @confam/sdk run test:fork
 */
const RPC = process.env.CONFAM_FORK_RPC;
const TAG = builderSuffix(CONFAM_BUILDER_CODE);
const { USDT, USDC } = celoPaymentTokens;
const CNGN = celoPayoutTokens.cNGN;
/** Accounts that hold plenty of each dollar on mainnet; impersonated on the fork to fund the buyer. */
const HOLDERS: [Address, Address][] = [
  ["0x5754284f345afc66a98fbB0a0Afe71e0F007B949", USDT.address],
  ["0x1a810e0B6c2dd5629AFa2f0c898b9512C6F78846", USDC.address], // the Uniswap v3 USDC/USD₮ pool
];
const PRICE = 250_000n; // 0.25 of a dollar per request
const TAB = 2_000_000n; // a 2 dollar tab
const REQUESTS = 3n; // per tab

const artifact = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`../../../contracts/out/${name}.sol/${name}.json`, import.meta.url), "utf8"),
  ) as { abi: Abi; bytecode: { object: Hex } };

describe.skipIf(!RPC)("tabs on a fork of Celo mainnet", () => {
  it("takes payment in USD₮ and in USDC, and pays the seller in cNGN either way", {
    timeout: 300_000,
  }, async () => {
    const chain = { ...celo, rpcUrls: { default: { http: [RPC as string] } } };
    const publicClient = createPublicClient({ chain, transport: http(RPC) }) as PublicClient;
    const walletFor = (account: LocalAccount) =>
      createWalletClient({ account, chain, transport: http(RPC) }).extend(publicActions);
    // biome-ignore lint/suspicious/noExplicitAny: anvil-only RPC methods are not in viem's public types.
    const rpc = (method: string, params: unknown[]) => (publicClient as any).request({ method, params });
    const balance = (token: Address, owner: Address) =>
      publicClient.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [owner] });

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
    for (const [holder, token] of HOLDERS) {
      await rpc("anvil_setBalance", [holder, "0x56BC75E2D63100000"]);
      await rpc("anvil_impersonateAccount", [holder]);
      const funding = await rpc("eth_sendTransaction", [
        {
          from: holder,
          to: token,
          data: encodeFunctionData({
            abi: parseAbi(["function transfer(address,uint256)"]),
            functionName: "transfer",
            args: [buyer.address, 20_000_000n],
          }),
        },
      ]);
      await publicClient.waitForTransactionReceipt({ hash: funding });
    }

    // --- Confam's contracts, deployed to the fork from the Foundry build output.
    const deployerWallet = walletFor(deployer);
    const deploy = async (name: string, args: unknown[]) => {
      const { abi, bytecode } = artifact(name);
      const hash = await deployerWallet.deployContract({ abi, bytecode: bytecode.object, args });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      return receipt.contractAddress as Address;
    };
    const venueRegistry = await deploy("VenueRegistry", [deployer.address]);
    const payoutAccountFactory = await deploy("PayoutAccountFactory", [
      venueRegistry,
      celoAddresses.settlement,
    ]);
    const walletDepositCollector = await deploy("WalletDepositCollector", [celoAddresses.settlement]);
    const allow = await deployerWallet.writeContract({
      address: venueRegistry,
      abi: venueRegistryAbi,
      functionName: "setVenue",
      args: [celoAddresses.uniswapRouter, celoAddresses.uniswapRouter, true],
    });
    await publicClient.waitForTransactionReceipt({ hash: allow });

    // --- Seller: paid in naira, accepts two dollars. USD₮ is the bridge; USDC may only become USD₮.
    const nairaFloor = routeFloorWad("1300", USDT, CNGN);
    const payoutAccount = await ensurePayoutAccount({
      publicClient,
      walletClient: walletFor(sellerOwner),
      factory: payoutAccountFactory,
      config: {
        owner: sellerOwner.address,
        operator: operator.address,
        recipient: sellerWallet,
        payoutToken: CNGN.address,
        bridgeToken: USDT.address,
        routes: [
          { tokenIn: USDT.address, tokenOut: CNGN.address, minRateWad: nairaFloor },
          { tokenIn: USDC.address, tokenOut: USDT.address, minRateWad: routeFloorWad("0.99", USDC, USDT) },
        ],
      },
      dataSuffix: TAG,
    });
    expect(payoutAccount.created).toBe(true);

    const facilitator = localFacilitatorClient(
      createFacilitator({ account: facilitatorKey, chain, rpcUrl: RPC as string, dataSuffix: TAG }),
    );
    const seller = await createSeller({
      inbox: payoutAccount.inbox,
      operator,
      facilitator,
      publicClient,
      tokens: [USDT, USDC],
    });

    const httpServer = new x402HTTPResourceServer(seller.resourceServer, {
      "GET /rate": {
        accepts: [seller.accept(PRICE, USDT)],
        description: "Spot naira rate",
        mimeType: "application/json",
      },
      "GET /history": {
        accepts: [seller.accept(PRICE, USDC)],
        description: "Naira rate history",
        mimeType: "application/json",
      },
    });
    await httpServer.initialize();
    const app = new Hono();
    app.use(paymentMiddlewareFromHTTPServer(httpServer, undefined, undefined, false));
    app.get("/rate", (c) => c.json({ pair: "USDT/NGN", rate: 1447.36 }));
    app.get("/history", (c) => c.json({ pair: "USDT/NGN", days: 30 }));
    const server = serve({ fetch: app.fetch, port: 0 });
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      // --- Buyer: one wallet deposit per tab, then vouchers.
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

      expect((await fetch(`${origin}/rate`)).status).toBe(402);

      for (const path of ["/rate", "/history"]) {
        for (let request = 1n; request <= REQUESTS; request++) {
          const response = await buyerKit.fetch(`${origin}${path}`);
          expect(response.status, `${path} request ${request}`).toBe(200);
        }
      }
      expect(deposits.map((d) => d.amount)).toEqual([TAB, TAB]);
      const depositTx = await publicClient.getTransaction({ hash: (deposits[0] as { hash: Hex }).hash });
      expect(depositTx.from.toLowerCase()).toBe(buyer.address.toLowerCase());
      expect(depositTx.input.endsWith(TAG.slice(2)), "the wallet's deposit carries the attribution tag").toBe(
        true,
      );

      // --- Seller's settlement agent: claim both tabs, swap the USDC to USD₮, pay everything out in naira.
      const pool = {
        publicClient,
        router: celoAddresses.uniswapRouter,
        quoter: celoAddresses.uniswapQuoter,
        fee: 100,
      };
      const agent = new SettlementAgent({
        channelManagers: seller.channelManagers,
        payoutAccount: payoutAccount.account,
        publicClient,
        operatorWallet: walletFor(operator),
        venues: [uniswapV3Venue(pool)],
        dataSuffix: TAG,
      });

      const report = await agent.tick();

      expect(report.warnings).toEqual([]);
      expect(report.holds).toEqual([]);
      // Both tabs' latest vouchers are claimed.
      expect(report.claims.reduce((total, claim) => total + claim.vouchers, 0)).toBe(2);
      // One transaction settles both tokens into the inbox and moves them into the payout account.
      expect(report.collected).toEqual([
        { token: USDT.address, amount: REQUESTS * PRICE },
        { token: USDC.address, amount: REQUESTS * PRICE },
      ]);
      expect(await balance(USDT.address, payoutAccount.inbox)).toBe(0n);

      // The USDC tab's earnings became USD₮ inside the account, at no worse than the 0.99 floor.
      expect(report.exchanges).toHaveLength(1);
      const [exchange] = report.exchanges;
      if (!exchange) throw new Error("expected an exchange");
      expect(exchange.tokenIn).toBe(USDC.address);
      expect(exchange.tokenOut).toBe(USDT.address);
      expect(exchange.spent).toBe(REQUESTS * PRICE);
      expect(exchange.rateWad).toBeGreaterThanOrEqual(parseRateWad("0.99"));

      // Then both tabs' earnings went out together as naira.
      expect(report.payouts).toHaveLength(1);
      const [payout] = report.payouts;
      if (!payout) throw new Error("expected a payout");
      expect(payout.tokenIn).toBe(USDT.address);
      expect(payout.spent).toBe(REQUESTS * PRICE + exchange.received);
      expect(payout.rateWad).toBeGreaterThanOrEqual(nairaFloor);
      expect(await balance(CNGN.address, sellerWallet)).toBe(payout.received);
      expect(await balance(USDT.address, payoutAccount.account)).toBe(0n);
      expect(await balance(USDC.address, payoutAccount.account)).toBe(0n);
      if (!report.collectTransaction) throw new Error("expected a collect transaction");
      for (const transaction of [report.collectTransaction, exchange.transaction, payout.transaction]) {
        const tx = await publicClient.getTransaction({ hash: transaction });
        expect(tx.input.endsWith(TAG.slice(2)), "the agent's transactions carry the attribution tag").toBe(
          true,
        );
      }

      // Nothing new was earned, so a second tick has nothing to do.
      const idle = await agent.tick();
      expect(idle.collectTransaction).toBeUndefined();
      expect(idle.exchanges).toEqual([]);
      expect(idle.payouts).toEqual([]);

      // --- The buyer closes both tabs and is refunded in the token each was opened with.
      for (const [path, token] of [
        ["/rate", USDT],
        ["/history", USDC],
      ] as const) {
        const before = await balance(token.address, buyer.address);
        await buyerKit.closeTab(`${origin}${path}`);
        expect((await balance(token.address, buyer.address)) - before, `${token.symbol} refund`).toBe(
          TAB - REQUESTS * PRICE,
        );
      }
    } finally {
      server.close();
    }
  });
});
