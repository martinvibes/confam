import { describe, expect, it } from "vitest";
import { assertPlainEoa, isPlainEoa, NotPlainEoaError } from "../src/eoa";

const address = "0x90F79bf6EB2c4f870365E785982E1f101E93b906";
const reader = (code: `0x${string}` | undefined) => ({ getCode: async () => code });

describe("eoa", () => {
  it("accepts an address with no code", async () => {
    expect(await isPlainEoa(reader(undefined), address)).toBe(true);
    expect(await isPlainEoa(reader("0x"), address)).toBe(true);
  });

  it("rejects an EIP-7702 delegated account, which signature checks treat as a contract", async () => {
    const delegated = "0xef0100ef7b31f45b19ffef6f1ff5ae684b78b1a86c1c0c";
    expect(await isPlainEoa(reader(delegated), address)).toBe(false);
    await expect(assertPlainEoa(reader(delegated), address, "receiver authorizer")).rejects.toThrow(
      NotPlainEoaError,
    );
    await expect(assertPlainEoa(reader(delegated), address, "receiver authorizer")).rejects.toThrow(
      /receiver authorizer .* has code/,
    );
  });

  it("passes silently for a plain account", async () => {
    await expect(assertPlainEoa(reader("0x"), address, "voucher signer")).resolves.toBeUndefined();
  });
});
