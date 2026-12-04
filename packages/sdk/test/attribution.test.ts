import { describe, expect, it } from "vitest";
import { appendSuffix, builderSuffix, CONFAM_BUILDER_CODE, repoCode } from "../src/attribution";

const MARKER = "80218021802180218021802180218021";

describe("attribution", () => {
  it("derives the Celo builder code from the repository slug", () => {
    expect(repoCode("martinvibes/confam")).toBe("celo_65192e24723f");
    expect(repoCode("https://github.com/MartinVibes/Confam")).toBe("celo_65192e24723f");
  });

  it("uses the code Loops House assigned at enrolment, which is not the repository-derived one", () => {
    expect(CONFAM_BUILDER_CODE).toBe("celo_d9ac5d1d31a2");
    expect(CONFAM_BUILDER_CODE).not.toBe(repoCode("martinvibes/confam"));
  });

  it("encodes a suffix as code, length, schema 0 and the ERC-8021 marker", () => {
    const code = CONFAM_BUILDER_CODE;
    const ascii = Buffer.from(code, "ascii").toString("hex");
    expect(builderSuffix(code)).toBe(`0x${ascii}${code.length.toString(16).padStart(2, "0")}00${MARKER}`);
  });

  it("appends the suffix after the calldata and leaves the calldata intact", () => {
    const data = "0xa9059cbb0000000000000000000000000000000000000000000000000000000000000001";
    const suffix = builderSuffix(CONFAM_BUILDER_CODE);
    const tagged = appendSuffix(data, suffix);
    expect(tagged.startsWith(data)).toBe(true);
    expect(tagged.endsWith(MARKER)).toBe(true);
    expect(tagged.length).toBe(data.length + suffix.length - 2);
  });

  it("returns the calldata unchanged when there is no suffix", () => {
    expect(appendSuffix("0x1234", undefined)).toBe("0x1234");
  });
});
