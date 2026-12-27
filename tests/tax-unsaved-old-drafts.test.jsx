import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { TaxCalculatorClient } from "@/components/tax/TaxCalculatorClient";
import { SAMPLE_FX_RATE } from "@/lib/sample/portfolioSample";
import { readBusiness } from "@/lib/tax/businessIncome";
import { readCredits } from "@/lib/tax/credits";
import { readInvestments } from "@/lib/tax/investments";
import { readResidence } from "@/lib/tax/residence";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

// A year saved to the account before a field was added has no key for it. The page keeps the
// year on this device read the way it reads it now, with the new fields at their defaults.
const oldShape = (year) => ({
  province: "ON",
  employmentIncome: "70000",
  taxDeducted: "14000",
  rrspContribution: "0",
  fhsaContribution: "0",
  business: { rentalGross: "1200" },
  credits: { medicalExpenses: "500" },
  investments: { interestIncome: "100" },
  updatedAt: year,
});
const newShape = (year) => {
  const old = oldShape(year);
  return {
    ...old,
    business: readBusiness(old.business),
    credits: readCredits(old.credits),
    investments: readInvestments(old.investments),
    residence: readResidence(),
    updatedAt: year + 1,
  };
};

const renderPage = (account) =>
  render(
    <TaxCalculatorClient
      accounts={[]}
      transactions={[]}
      contributionEntries={[]}
      fxRate={SAMPLE_FX_RATE}
      initialSavedDrafts={account}
    />,
  );

describe("years saved before new fields were added", () => {
  it("has nothing to save when the device copy only adds the new fields at their defaults", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }),
    );
    window.localStorage.setItem(
      "uw_tax_calculator_drafts_v1",
      JSON.stringify({ 2023: newShape(2023), 2024: newShape(2024) }),
    );
    renderPage({ 2023: oldShape(2023), 2024: oldShape(2024) });
    expect(
      screen.getByRole("button", { name: "Saved in your account" }),
    ).toBeDisabled();
  });

  it("still asks to save an amount changed on this device", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }),
    );
    const changed = newShape(2024);
    changed.credits = readCredits({ medicalExpenses: "900" });
    window.localStorage.setItem(
      "uw_tax_calculator_drafts_v1",
      JSON.stringify({ 2023: newShape(2023), 2024: changed }),
    );
    renderPage({ 2023: oldShape(2023), 2024: oldShape(2024) });
    expect(
      screen.getByRole("button", { name: /Save to your account/ }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: /Save to your account/ }).textContent +
        document.body.textContent,
    ).toMatch(/2024: credits/);
    expect(document.body.textContent).not.toMatch(/2023: /);
  });
});
