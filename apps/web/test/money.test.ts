import { describe, expect, it } from "vitest";
import { formatLocal, formatNaira, formatRate, formatUsdt, localFor, nairaFor } from "@/lib/money";

describe("money", () => {
  it("formats USD₮ base units with a fixed number of decimals, truncating", () => {
    expect(formatUsdt(824_000n)).toBe("0.8240");
    expect(formatUsdt(2_000_000n)).toBe("2.0000");
    expect(formatUsdt(1_234_567n)).toBe("1.2345");
    expect(formatUsdt(1_234_567n, 2)).toBe("1.23");
    expect(formatUsdt(0n)).toBe("0.0000");
    expect(formatUsdt(1_000_000n, 0)).toBe("1");
    expect(formatUsdt(1_999_999n, 0)).toBe("1");
  });

  it("splits a naira amount into grouped naira and two-digit kobo", () => {
    expect(formatNaira(2_167_822_019n)).toEqual({ whole: "2,167", kobo: "82" });
    expect(formatNaira(1_111_900_000_000n)).toEqual({ whole: "1,111,900", kobo: "00" });
    expect(formatNaira(5_000n)).toEqual({ whole: "0", kobo: "00" });
    expect(formatNaira(0n)).toEqual({ whole: "0", kobo: "00" });
  });

  it("converts dollars to naira at a quoted rate without floating point", () => {
    // Textile preview: 1.000000 USD₮ buys 1,445.298303 cNGN.
    const rate = 1_445_298_303n;
    expect(nairaFor(1_500_000n, rate)).toBe(2_167_947_454n);
    expect(nairaFor(0n, rate)).toBe(0n);
  });

  it("formats a rate as naira per dollar", () => {
    expect(formatRate(1_445_298_303n)).toBe("1,445.29");
  });

  it("formats a local amount of any token precision to two places, truncating", () => {
    expect(formatLocal(1_525_518_709n, 6)).toEqual({ whole: "1,525", cents: "51" }); // cNGN
    expect(formatLocal(1_850_284n, 2)).toEqual({ whole: "18,502", cents: "84" }); // IDRX
    expect(formatLocal(1_734_440_705_017_000_902_088n, 18)).toEqual({ whole: "1,734", cents: "44" }); // wARS
    expect(formatLocal(5_601_113_107_951_184_036n, 18)).toEqual({ whole: "5", cents: "60" }); // wBRL
    expect(formatLocal(0n, 18)).toEqual({ whole: "0", cents: "00" });
    expect(formatLocal(9n, 2)).toEqual({ whole: "0", cents: "09" });
  });

  it("converts dollars to any local currency at the rate one dollar buys", () => {
    // Textile previews: 1.000000 USD₮ buys 18,502.84 IDRX and 1,734.44 wARS.
    expect(localFor(1_100_000n, 1_850_284n)).toBe(2_035_312n);
    expect(localFor(2_000_000n, 1_734_440_705_017_000_902_088n)).toBe(3_468_881_410_034_001_804_176n);
    expect(localFor(0n, 1_850_284n)).toBe(0n);
  });
});
