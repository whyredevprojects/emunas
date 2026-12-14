// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { UI_LANGS, siteStatsLabel } from "@emunas/i18n";
import { HOME_PRIVACY_PAGE, homePath } from "@emunas/links";
import { afterEach, describe, expect, it, vi } from "vitest";

const origin = vi.hoisted(() => ({ value: null as string | null }));
vi.mock("./privacy-link.ts", async (load) => ({
  ...(await load<typeof import("./privacy-link.ts")>()),
  currentHomeOrigin: () => origin.value,
}));

import { homeOrigin } from "./privacy-link.ts";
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

describe("ShellLinks", () => {
  it("renders the Privacy link in every interface language", () => {
    origin.value = "https://emunas.example";
    for (const ui of UI_LANGS) {
      render(<ShellLinks ui={ui} />);
      const link = screen.getByRole("link", { name: siteStatsLabel("footerLink", ui) });
      expect(link.getAttribute("href")).toBe(`https://emunas.example${homePath(ui, HOME_PRIVACY_PAGE)}`);
      expect(link.getAttribute("hreflang")).toBe(ui);
      cleanup();
    }
  });

  it("renders nothing without a home origin", () => {
    const { container } = render(<ShellLinks ui="en" />);
    expect(container.innerHTML).toBe("");
  });
});
