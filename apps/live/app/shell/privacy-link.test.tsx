// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { UI_LANGS, siteStatsLabel } from "@emunas/i18n";
import { afterEach, describe, expect, it, vi } from "vitest";

const origin = vi.hoisted(() => ({ value: null as string | null }));
vi.mock("./privacy-link.ts", async (load) => ({
  ...(await load<typeof import("./privacy-link.ts")>()),
  currentHomeOrigin: () => origin.value,
}));

import { homeOrigin, privacyPath, privacyUrl } from "./privacy-link.ts";
import { ShellLinks } from "./ShellLinks.tsx";

afterEach(() => {
  cleanup();
  origin.value = null;
});

describe("homeOrigin", () => {
  it("takes build config first", () => {
    expect(homeOrigin({ VITE_EMUNAS_HOME_ORIGIN: "http://localhost:4321/" }, null)).toBe("http://localhost:4321");
    expect(homeOrigin({ VITE_EMUNAS_DOMAIN: "emunas.example" }, null)).toBe("https://emunas.example");
  });

  it("derives the apex from analyze.<domain>, and emunas-home from the Analyze workers.dev host", () => {
    expect(homeOrigin({}, { protocol: "https:", host: "analyze.emunas.com" })).toBe("https://emunas.com");
    expect(homeOrigin({}, { protocol: "https:", host: "emunas-live.acct.workers.dev" })).toBe("https://emunas-home.acct.workers.dev");
    expect(homeOrigin({}, { protocol: "https:", host: "emunas-live-staging.acct.workers.dev" })).toBe(
      "https://emunas-home-staging.acct.workers.dev",
    );
  });

  it("is null where it cannot be told (local dev)", () => {
    expect(homeOrigin({}, { protocol: "http:", host: "127.0.0.1:4173" })).toBeNull();
    expect(homeOrigin({}, null)).toBeNull();
  });
});

describe("privacyUrl", () => {
  it("is the home Privacy page in the interface language", () => {
    expect(privacyPath("en")).toBe("/privacy/");
    expect(privacyPath("yi")).toBe("/yi/privacy/");
    expect(privacyPath("he")).toBe("/he/privacy/");
    expect(privacyUrl("https://emunas.com", "he")).toBe("https://emunas.com/he/privacy/");
    expect(privacyUrl(null, "en")).toBeNull();
  });
});

describe("ShellLinks", () => {
  it("renders the Privacy link in every interface language", () => {
    origin.value = "https://emunas.example";
    for (const ui of UI_LANGS) {
      render(<ShellLinks ui={ui} />);
      const link = screen.getByRole("link", { name: siteStatsLabel("footerLink", ui) });
      expect(link.getAttribute("href")).toBe(`https://emunas.example${privacyPath(ui)}`);
      expect(link.getAttribute("hreflang")).toBe(ui);
      cleanup();
    }
  });

  it("renders nothing without a home origin", () => {
    const { container } = render(<ShellLinks ui="en" />);
    expect(container.innerHTML).toBe("");
  });
});
