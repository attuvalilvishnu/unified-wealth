# Tax engine roadmap

The goal: anyone resident in Canada, outside Quebec, can use the Tax page to produce a valid T1 return for 2024, 2025 or 2026.

This file lists what is built, what is left, and the rules to follow. Work through the items in order and update this file as you finish them.

## Rules

- **Use only official figures.** Take rates, credits and thresholds from canada.ca (CRA) or the province's own site, and write the source URL next to each table in code. Never estimate or invent a figure. If a year is not published, borrow the latest table and mark the result as an estimate in the page (as `ccbTable` does).
- **Quebec is out of scope.** It is left out of the province pickers on purpose; a saved QC return only gets a warning banner.
- **Tests:** vitest with Testing Library (`npx vitest run`). Run eslint as well. `tests/portfolio-streaming.test.jsx` sometimes times out in the full run. It passes on its own and has nothing to do with tax.
- **Spouse privacy:** if a user sets "Show my personal financial info to my spouse" to off (`share_finances_with_spouse` in user_metadata), send the spouse only what their return needs. See `onlyWhatIsNeeded` in `spouseLink.js`. Any new field shared between spouses must respect this setting.
- **Unsaved changes:** a value that is worked out or carried over (for example the spouse's figures, or carried-over children) must never mark a year as "Not saved". The same goes for the filed-year banner, which compares the return with the notice of assessment.
- **Commits and pushes:** only when the user asks. Pushes go to `main`, and Vercel deploys from there. Never commit `.env*`.

## What is built

| Area | Where |
|---|---|
| Federal and provincial brackets, credits, payroll (CPP, CPP2, EI), dividends, AMT, 2024–2026 | `src/lib/tax/rates.js`, `src/lib/tax/canadianTax.js` |
| T4 upload and parsing, including Box 10 (province of employment) | `src/lib/tax/t4Parser.js` |
| "No T4 this year" | `TaxCalculatorClient.jsx` (`noT4`) |
| Investment income: interest, dividends, foreign income | `src/lib/tax/investments.js` |
| Capital gains from brokerage trades: average cost pooled across non-registered accounts, superficial losses, USD to CAD at Bank of Canada rates | `src/lib/tax/acb.js`, `src/components/tax/BrokerageGains.jsx`, `src/app/api/fx/usdcad/route.js` |
| Work from home (T777S) | `src/lib/tax/workFromHome.js` |
| RRSP deduction from contributions; spousal RRSP ("Who pays into it?") | `TaxCalculatorClient.jsx`, `src/lib/portfolio/contributions.js` (`isSpousalRrsp`) |
| Carry-over between years | `src/lib/tax/carryOver.js` |
| T1 lines, worksheet and exports (PDF, XLSX, JSON, summary PDF), with phone preview | `t1Return.js`, `t1Files.js`, `summaryPdf.js`, `filingLines.js`, `components/tax/PdfPreview.jsx` |
| Personal details for T1 Step 1 | `t1Personal.js`, `components/tax/T1DetailsForm.jsx` |
| Canada Child Benefit and Child Disability Benefit estimate (base years 2024 and 2025 checked against canada.ca) | `src/lib/tax/childBenefit.js`, `components/tax/FamilyBenefit.jsx` |
| Spouse linking (asked for in Community chat, approved by the other spouse), spouse's net income and refund, shared children | `supabase/migrations/0021_tax_spouse_links.sql`, `src/lib/tax/spouseLink.js`, `src/app/api/tax/spouse/route.js`, `components/tax/useSpouseLink.js`, `components/messages/SpouseLinkAction.jsx` |
| Spouse privacy setting (Settings, Security tab) | `components/settings/SettingsView.jsx`, `src/app/api/profile/route.js` |

Tests: `tax-calculator`, `tax-rules`, `tax-investments`, `tax-acb`, `tax-filed-pdf`, `t1-export`, `t1-personal`, `t4-upload`, `t4-province`, `child-benefit`, `spouse-link`, `work-from-home`, `filing-lines`, `settings-view`.

## Still to do

### 1. Filing together

- ~~Export both spouses' T1 and summary PDFs in one action.~~ Dropped (2026-12-23): CRA takes two separate returns, and each spouse downloads their own T1 from their own login, with their own Step 1 details.
- [x] Fill the T1 Step 1 spouse section in CRA's 2025 order and wording: first name (from the linked spouse), SIN (typed, kept like the member's own), self-employed, net income (line 23600, from the linked spouse), and UCCB lines 11700/21300 as nil. Checked against CRA's 2025 T1 e-text (5006-r-25e.txt).

### 2. Phase 3: other kinds of income

Nothing here has been started.

- [ ] OAS (line 11300), with the OAS recovery tax (lines 23500 and 42200). Thresholds are in the reference figures below.
- [ ] CPP and QPP benefits (line 11400).
- [ ] Pensions, RRIF and annuities (line 11500), and pension income splitting (T1032, lines 21000 and 11600).
- [ ] EI benefits (line 11900), and EI benefit repayment (lines 23500 and 42200).
- [ ] RRSP withdrawals (line 12900); Home Buyers' Plan and Lifelong Learning Plan repayments (Schedule 7).
- [ ] T4A slips: pension, other income, scholarships (line 13010), and self-employed commissions.
- [ ] Self-employment (T2125, lines 13500–14300), with CPP on self-employment (Schedule 8) and its deduction (lines 22200 and 31000).
- [ ] Rental income (T776, line 12600).
- [ ] Other income (line 13000) and the TFSA over-contribution warning.
- [x] Add CSV to the T1 export options, next to PDF, XLSX, JSON and the summary PDF. Use the same rows as the XLSX (`t1SheetRows` in `t1Files.js`) and add a matching test in `t1-export.test.jsx`.

### 3. Phase 4: credits and benefits

- [ ] Age amount (line 30100) and pension income amount (line 31400), both federal and provincial. Figures are below.
- [ ] Own tuition (Schedule 11, line 32300) and its carry-forward; student loan interest (line 31900).
- [ ] Medical expenses (line 33099/33199): 3% of net income or the threshold, whichever is lower.
- [ ] Disability amount (line 31600) and transfer from a dependant (line 31800); caregiver amounts (line 30450 and others).
- [ ] Eligible dependant (line 30400); home buyers' amount (line 31270); donations (Schedule 9).
- [ ] Moving expenses (line 21900), support payments (line 22000), child care expenses (T778, line 21400).
- [ ] Canada workers benefit (Schedule 6, line 45300).
- [ ] Provincial credits and benefits, such as the Ontario Trillium Benefit (ON-BEN) and the Ontario Child Benefit.
- [ ] GST/HST credit estimate.

### 4. Phase 5: a return that can be filed

- [ ] Fill CRA's official fillable T1, Schedule 3 and provincial 428 PDFs, not only our own layout.
- [ ] Check the engine against CRA worked examples and real notices of assessment.
- [ ] Part-year residents (immigrants and emigrants); business income in more than one province (T2203); instalments.

### 5. Smaller items

- [ ] Schedule 3: list each sale on its own line; today the PDF shows totals only.
- [ ] The Contributions page still counts spousal RRSP deposits the old way, against the annuitant. They should count for the contributor, as the Tax page does.
- [ ] CCB tables: add base year 2026 (payments from July 2027) when canada.ca publishes it.
- [ ] Ontario Child Benefit is not in the child benefit estimate.

## Reference figures for Phase 3 and 4

Collected 2026-12-23 and not yet in the code. Check them against the source before using them.

**Federal figures** come from CRA's indexation page (https://www.canada.ca/en/revenue-agency/services/tax/individuals/frequently-asked-questions-individuals/adjustment-personal-income-tax-benefit-amounts.html). The exceptions are marked TT, meaning taxtips.ca.

| Item | 2024 | 2025 | 2026 |
|---|---|---|---|
| Age amount (max) | 8,790 | 9,028 | 9,208 |
| Age amount income threshold (reduced by 15% of income above it) | 44,325 | 45,522 | 46,432 |
| Pension income amount max (TT; check on canada.ca) | 2,000 | 2,000 | 2,000 |
| OAS recovery threshold | 90,997 | 93,454 | 95,323 |
| Canada caregiver, child, spouse or eligible dependant | 2,616 | 2,687 | 2,740 |
| Canada caregiver, infirm dependant 18 or older (max) | 8,375 | 8,601 | 8,773 |
| Caregiver 18+ income threshold | 19,666 | 20,197 | 20,601 |
| Disability amount | 9,872 | 10,138 | 10,341 |
| Disability supplement, under 18 (max) | 5,758 | 5,914 | 6,032 |
| Child care or attendant care threshold for the supplement | 3,373 | 3,464 | 3,533 |
| Eligible dependant max (income below the 29% bracket) | 15,705 | 16,129 | 16,452 |
| Medical expense threshold (or 3% of net income, if lower) | 2,759 | 2,834 | 2,890 |
| CWB single: max / phase-out starts | 1,590 / 26,149 | 1,633 / 26,855 | 1,665 / 27,392 |
| CWB family: max / phase-out starts | 2,739 / 29,833 | 2,813 / 30,639 | 2,869 / 31,251 |
| CWB disability supplement max | 821 | 843 | 860 |

**Provincial age and pension amounts** below come from taxtips.ca, not an official source: tax-credits-2024-base.htm, tax-credits-2025-base.htm and tax-credits-2026.htm under https://www.taxtips.ca/nrcredits/. Check each figure on the province's own site or on CRA's form 428 for the year before putting it in the code. The age amount is reduced by 15% of net income above the threshold. Each cell reads age amount / threshold / pension max.

| Prov | 2024 | 2025 | 2026 |
|---|---|---|---|
| AB | 6,099 / 45,400 / 1,685 | 6,221 / 46,308 / 1,719 | 6,345 / 47,234 / 1,753 |
| BC | 5,641 / 41,993 / 1,000 | 5,799 / 43,169 / 1,000 | 5,927 / 44,119 / 1,000 |
| MB | 3,728 / 27,749 / 1,000 | 3,728 / 27,749 / 1,000 | 3,728 / 27,749 / 1,000 |
| NB | 5,878 / 43,763 / 1,000 | 6,037 / 44,945 / 1,000 | 6,158 / 45,844 / 1,000 |
| NL | 6,905 / 37,842 / 1,000 | 7,064 / 38,712 / 1,000 | 7,142 / 39,138 / 1,000 |
| NS | 4,141 / 30,828 / 1,173 | 5,734 / 30,828 / 1,173 | 5,826 / 30,828 / 1,173 |
| NT | 8,498 / 44,324 / 1,000 | 8,727 / 45,522 / 1,000 | 8,902 / 46,432 / 1,000 |
| NU | 11,980 / 44,325 / 2,000 | 12,303 / 45,522 / 2,000 | 12,550 / 46,432 / 2,000 |
| ON | 6,054 / 45,068 / 1,714 | 6,223 / 46,330 / 1,762 | 6,342 / 47,210 / 1,796 |
| PE | 5,595 / 33,740 / 1,000 | 6,510 / 36,600 / 1,000 | 6,510 / 36,600 / 1,000 |
| SK | 5,633 / 41,933 / 1,000 | 5,785 / 43,065 / 1,000 | 5,901 / 43,927 / 1,000 |
| YT | 8,790 / 44,325 / 2,000 | 9,028 / 45,522 / 2,000 | 9,208 / 46,432 / 2,000 |

Notes:

- TaxTips says its 2024 provincial figures were "not yet all confirmed".
- Nova Scotia has extra age and personal amounts not shown above.
- Manitoba does not index these amounts.
- Prince Edward Island changed its amounts in its 2025 and 2026 budgets.
- Budget 2026 proposes renaming the CWB from 2027; this does not change the 2026 figures.

CRA documents downloaded earlier (T4127 payroll formulas, ON428, T2209, 5006-C) were saved only in a temporary scratch folder. Download them again from canada.ca when needed.
