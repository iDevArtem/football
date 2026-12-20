import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  hasTelegramLaunchParams,
  isStandalonePwa,
  toAppleMapsUrl,
  toTelegramNativeUrl,
  shareOrOpenTelegram,
} from "./pwa.ts";

describe("hasTelegramLaunchParams", () => {
  it("recognizes Telegram launch data in the fragment or query", () => {
    assert.ok(hasTelegramLaunchParams(new URL("https://app.test/#tgWebAppData=test")));
    assert.ok(hasTelegramLaunchParams(new URL("https://app.test/?x=1&tgWebAppStartParam=game")));
  });

  it("does not load the SDK for ordinary PWA navigation or encoded links", () => {
    assert.equal(hasTelegramLaunchParams(new URL("https://app.test/cabinet/games")), false);
    assert.equal(hasTelegramLaunchParams(new URL("https://app.test/?next=%23tgWebAppData%3Dtest")), false);
  });
});

describe("toTelegramNativeUrl", () => {
  it("converts bot start link to tg://resolve", () => {
    assert.equal(
      toTelegramNativeUrl("https://t.me/my_bot?start=login_123"),
      "tg://resolve?domain=my_bot&start=login_123"
    );
  });

  it("converts plain bot link without query to tg://resolve", () => {
    assert.equal(
      toTelegramNativeUrl("https://t.me/my_bot"),
      "tg://resolve?domain=my_bot"
    );
  });

  it("converts share/url link to tg://msg_url", () => {
    assert.equal(
      toTelegramNativeUrl(
        "https://t.me/share/url?url=https%3A%2F%2Fapp.test&text=Hi"
      ),
      "tg://msg_url?url=https%3A%2F%2Fapp.test&text=Hi"
    );
  });

  it("strips leading @ from username and ignores domain query override", () => {
    assert.equal(
      toTelegramNativeUrl("https://t.me/@my_bot?start=1&domain=evil"),
      "tg://resolve?domain=my_bot&start=1"
    );
  });

  it("converts invite links to tg://join and returns null for channel/post links", () => {
    assert.equal(
      toTelegramNativeUrl("https://t.me/+abc123"),
      "tg://join?invite=abc123"
    );
    assert.equal(
      toTelegramNativeUrl("https://t.me/joinchat/xyz789"),
      "tg://join?invite=xyz789"
    );
    assert.equal(toTelegramNativeUrl("https://t.me/channel/123"), null);
    assert.equal(toTelegramNativeUrl("https://t.me/c/123/456"), null);
  });

  it("returns null for non-Telegram URLs or malformed strings", () => {
    assert.equal(toTelegramNativeUrl("https://example.com/foo"), null);
    assert.equal(toTelegramNativeUrl("not-a-url"), null);
    assert.equal(toTelegramNativeUrl("https://t.me/"), null);
  });
});

describe("toAppleMapsUrl", () => {
  it("uses addressQuery when provided", () => {
    assert.equal(
      toAppleMapsUrl(
        "https://www.google.com/maps/search/?api=1&query=Arena%201",
        "Arena 1"
      ),
      "maps://?q=Arena%201"
    );
  });

  it("extracts q or query from Google Maps URL when addressQuery is omitted", () => {
    assert.equal(
      toAppleMapsUrl("https://maps.google.com/?q=50.45,30.52"),
      "maps://?q=50.45%2C30.52"
    );
    assert.equal(
      toAppleMapsUrl("https://www.google.com/maps/search/?api=1&query=Kyiv"),
      "maps://?q=Kyiv"
    );
  });

  it("returns null when neither addressQuery nor URL query exists", () => {
    assert.equal(toAppleMapsUrl("https://maps.google.com/"), null);
    assert.equal(toAppleMapsUrl("invalid-url"), null);
  });
});

describe("isStandalonePwa", () => {
  it("returns true when display-mode: standalone matches", () => {
    const fakeWin = {
      matchMedia: (q: string) => ({ matches: q === "(display-mode: standalone)" }),
      navigator: {},
    } as unknown as Window;
    assert.equal(isStandalonePwa(fakeWin), true);
  });

  it("returns true when navigator.standalone is true (iOS Safari)", () => {
    const fakeWin = {
      matchMedia: () => ({ matches: false }),
      navigator: { standalone: true },
    } as unknown as Window;
    assert.equal(isStandalonePwa(fakeWin), true);
  });

  it("returns false in regular browser tab", () => {
    const fakeWin = {
      matchMedia: () => ({ matches: false }),
      navigator: { standalone: false },
    } as unknown as Window;
    assert.equal(isStandalonePwa(fakeWin), false);
  });
});

describe("shareOrOpenTelegram", () => {
  it("returns shared when navigator.share succeeds in standalone mode", async () => {
    let sharedPayload: ShareData | null = null;
    const result = await shareOrOpenTelegram({
      title: "Матч",
      text: "Матч",
      url: "https://app.test/g/1",
      tgShareUrl: "https://t.me/share/url?url=https%3A%2F%2Fapp.test%2Fg%2F1",
      _env: {
        standalone: true,
        share: async (data) => {
          sharedPayload = data;
        },
      },
    });
    assert.equal(result, "shared");
    assert.deepEqual(sharedPayload, {
      title: "Матч",
      text: "Матч",
      url: "https://app.test/g/1",
    });
  });

  it("returns cancelled on AbortError without triggering fallback", async () => {
    let copied = false;
    let opened = false;
    const abortErr = Object.assign(new Error("Abort"), { name: "AbortError" });
    const result = await shareOrOpenTelegram({
      title: "Матч",
      text: "Матч",
      url: "https://app.test/g/1",
      tgShareUrl: "https://t.me/share/url?url=https%3A%2F%2Fapp.test%2Fg%2F1",
      copyToClipboard: async () => {
        copied = true;
        return true;
      },
      _env: {
        standalone: true,
        share: async () => {
          throw abortErr;
        },
        openFallback: () => {
          opened = true;
        },
      },
    });
    assert.equal(result, "cancelled");
    assert.equal(copied, false);
    assert.equal(opened, false);
  });

  it("falls back to clipboard in standalone mode when navigator.share is unavailable", async () => {
    let copiedText = "";
    const result = await shareOrOpenTelegram({
      title: "Матч",
      text: "Матч",
      url: "https://app.test/g/1",
      tgShareUrl: "https://t.me/share/url?url=https%3A%2F%2Fapp.test%2Fg%2F1",
      copyToClipboard: async (text) => {
        copiedText = text;
        return true;
      },
      _env: {
        standalone: true,
        share: undefined,
      },
    });
    assert.equal(result, "copied");
    assert.equal(copiedText, "https://app.test/g/1");
  });

  it("skips navigator.share inside TMA and opens tgShareUrl via fallback", async () => {
    let sharedCalled = false;
    let openedUrl = "";
    const result = await shareOrOpenTelegram({
      title: "Матч",
      text: "Матч",
      url: "https://app.test/g/1",
      tgShareUrl: "https://t.me/share/url?url=https%3A%2F%2Fapp.test%2Fg%2F1",
      isTma: true,
      _env: {
        standalone: false,
        mobile: true,
        share: async () => {
          sharedCalled = true;
        },
        openFallback: (u) => {
          openedUrl = u;
        },
      },
    });
    assert.equal(result, "opened");
    assert.equal(sharedCalled, false);
    assert.equal(
      openedUrl,
      "https://t.me/share/url?url=https%3A%2F%2Fapp.test%2Fg%2F1"
    );
  });
});
