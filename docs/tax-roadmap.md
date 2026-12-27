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
| T1 lines, worksheet and exports (PDF, XLSX, CSV, JSON, summary PDF) | `t1Return.js` (`buildT1`, `t1Csv`, `t1Json`), `t1Files.js`, `summaryPdf.js`, `filingLines.js` |
| PDF preview on every screen: pages drawn with unpdf, thumbnails on the left (hidden on phones), zoom 50–300% and fit to width, in a window up to 1200px wide (`Modal` `page` prop) | `components/tax/PdfPreview.jsx`, `components/common/Modal.jsx` |
| Personal details for T1 Step 1, with the spouse section; "Skip details" and "Save and continue" are labelled buttons at the foot of the form, and a skip lasts for one export only | `t1Personal.js`, `components/tax/T1DetailsForm.jsx`, `components/tax/FilingHelperModal.jsx` |
| Canada Child Benefit and Child Disability Benefit estimate (base years 2024 and 2025 checked against canada.ca) | `src/lib/tax/childBenefit.js`, `components/tax/FamilyBenefit.jsx` |
| Spouse linking (asked for in Community chat, approved by the other spouse), spouse's net income and refund, shared children | `supabase/migrations/0021_tax_spouse_links.sql`, `src/lib/tax/spouseLink.js`, `src/app/api/tax/spouse/route.js`, `components/tax/useSpouseLink.js`, `components/messages/SpouseLinkAction.jsx` |
| Spouse privacy setting (Settings, Security tab) | `components/settings/SettingsView.jsx`, `src/app/api/profile/route.js` |

Tests: `tax-calculator`, `tax-rules`, `tax-investments`, `tax-acb`, `tax-filed-pdf`, `t1-export`, `t1-personal`, `t4-upload`, `t4-province`, `child-benefit`, `spouse-link`, `work-from-home`, `filing-lines`, `settings-view`.

## Still to do

### Left for later (paused 2026-12-27)

Everything in the phases below is built except these. Each item says where its details are.

Waiting on someone else:

1. Check the engine against real notices of assessment: needs the member's own notices (Phase 5).
2. CCB tables for base year 2026 (payments from July 2027): canada.ca hasn't published them (smaller items).
3. The 2026 Forms 428: the 2026 provincial amounts are 2025's indexed until CRA's 2026 forms are out in January 2027 (Phase 4, age amount; Phase 5, low-income reductions).
4. Alberta child and family benefit, the working component's reduction over the upper threshold: its rate is in Alberta's Personal Income Tax Act, which wasn't reachable (Phase 4).

Bigger pieces of work:

5. Form T2203, business income in more than one province: only the notice is done (Phase 5).
6. Caregiver amounts (lines 30425, 30450 and others), the disability under-18 supplement, line 32400, line 33199 and the refundable medical expense supplement (Phase 4).
7. The other provinces' and territories' benefits besides Ontario, BC and Alberta, and the provincial top-ups paid with the Groceries and Essentials Benefit (Phase 4).
8. Self-employment and rental extras: EI on self-employment, more than one business, one T776 per property, the CCA schedule, GST/HST (Phase 3).

Smaller gaps:

9. The Calculator page and the assistant's portfolio summary still count spousal RRSPs the old way (smaller items).
10. Pension splitting: moving the tax deducted on the split pension (T1032 Step 3); spousal RRIF amounts over the minimum (Phase 3).
11. Low-income reductions: the unused part moving to the other spouse (NL, PE, NB), PE's age reduction for the spouse (Phase 5).
12. Ontario: the senior homeowners' property tax grant, long-term care and reserve energy costs, shared custody, filling the ON-BEN form (Phase 4).
13. Instalments for farmers and fishers (Phase 5).
14. Schedule 3: the year acquired, and lines 17400 and 17600 (smaller items).
15. Part-year residents: the GST/HST credit and CCB for newcomers (RC151, RC66) (Phase 5).
16. Provincial tuition and tuition transfers to a parent; the age amount from the date of birth instead of the "65 or older" box (Phase 4).

### Suggested order (agreed 2026-12-23)

Work through these in order. The times are rough estimates of session time, including the CRA figures, tests and a phone check. For scale, the pensions and benefits batch took about an hour.

1. ~~Age amount (line 30100) and pension income amount (line 31400), federal and provincial~~ (done 2026-12-26).
2. ~~TFSA over-contribution warning~~ (done 2026-12-26).
3. ~~Home Buyers' Plan and Lifelong Learning Plan repayments (Schedule 7)~~ (done 2026-12-26).
4. ~~Rental income (T776, line 12600)~~ (done 2026-12-26).
5. ~~Spousal RRSP withdrawals within 3 years of a contribution, taxed to the contributor~~ (done 2026-12-26).
6. ~~Self-employment (T2125), with T4A box 020 commissions and CPP on self-employment (Schedule 8)~~ (done 2026-12-26).
7. ~~Pension income splitting between linked spouses (T1032)~~ (done 2026-12-26).

That finishes Phase 3: about 8–10 hours in all. Then the rest of Phase 4, Phase 5 and the smaller items below.

### 1. Filing together

- ~~Export both spouses' T1 and summary PDFs in one action.~~ Dropped (2026-12-23): CRA takes two separate returns, and each spouse downloads their own T1 from their own login, with their own Step 1 details.
- [x] Fill the T1 Step 1 spouse section in CRA's 2025 order and wording: first name (from the linked spouse), SIN (typed, kept like the member's own), self-employed, net income (line 23600, from the linked spouse), and UCCB lines 11700/21300 as nil. Checked against CRA's 2025 T1 e-text (5006-r-25e.txt).

### 2. Phase 3: other kinds of income

Done so far (2026-12-23): the slips in `src/lib/tax/incomeSlips.js`, kept in the draft as `incomeSlips` (like `investments`), shown on the Income tab under the T4. The social benefits repayment is in `canadianTax.js` (`socialBenefitsRepayment`), with its thresholds in `rates.js` (`SOCIAL_BENEFITS_REPAYMENT`). Tests: `tax-income-slips`.

- [x] OAS (line 11300, T4A(OAS) box 18), with the OAS recovery tax (lines 23500 and 42200): 15% of net income over the threshold, at most the OAS received.
- [x] CPP and QPP benefits (line 11400, T4A(P) box 20).
- [x] Pensions (line 11500, T4A box 016) and RRIF payments (T4RIF box 16: line 11500 at 65 or older, else line 13000; the page asks "65 or older on December 31").
- [x] Pension income splitting (T1032, lines 21000 and 11600): up to half the eligible pension (box 016; RRIF at 65 or older), each side's pension amount on what counts (under 65, only the registered pension part of a split received). Linked spouses get the split received from the other's saved numbers, and a suggestion of the split (by whole percent) that leaves the two of them the least tax. Not yet: moving the tax deducted on the split pension (T1032 Step 3) — the receiver should claim that share on line 43700.
- [x] EI benefits (line 11900, T4E box 14), and EI benefit repayment (lines 23500 and 42200): 30% of the lesser of T4E box 15 and net income over 1.25 times the maximum insurable earnings, worked out before the OAS recovery. CRA's page states only the 2025 threshold (82,125); 2024 and 2026 come from the same rule. Exemptions are left to the slip: the member enters box 15 only when box 7 shows 30%.
- [x] RRSP withdrawals (line 12900, T4RSP boxes 16, 18, 20, 22, 26, 28 and 34 together).
- [x] Spousal RRSP withdrawals within 3 years of the spouse's last contribution (Form T2205): taxed to the contributor, up to what they paid into spousal RRSPs in the year and the 2 before; the tax deducted stays with the annuitant. Linked spouses get both amounts from each other's saved numbers (spousalPaid, incomeSlips.spousalRrspWithdrawal); otherwise typed in. Not yet: spousal RRIF amounts over the minimum.
- [x] Home Buyers' Plan and Lifelong Learning Plan repayments (Schedule 7): the minimum due (from the notice of assessment) and what was marked as repaid, at the end of the pensions and slips section. Repayments are not deducted (line 20800 is the rest) and use no RRSP room; a shortfall is income on line 12900.
- [x] T4A slips: pension (box 016), lump sums and other income (boxes 018 and 028, line 13000), taxable scholarships (box 105, line 13010; the member leaves out the exempt part), and the tax deducted on all these slips (line 43700).
- [x] T4A box 020 self-employed commissions: entered as gross commission income under Self-employment (kind: Commission, lines 13899 and 13900).
- [x] Self-employment (T2125, lines 13499–13900 by kind: business, professional or commission), with CPP on self-employment (Schedule 8: 9.9% base and 2% first additional to the YMPE over $3,500, 8% second additional to the YAMPE, less what was paid through employment) on lines 22200, 31000 and 42100. Business use of home can't make a loss. All of one kind together; T4 box 14 stands for box 26. Not yet: EI on self-employment, more than one business, the CCA schedule (CCA is typed in), GST/HST.
- [x] Rental income (T776, lines 12599 and 12600): all properties together, the main expense lines, your share as a co-owner, and CCA typed in (it can't make a rental loss). A loss comes off other income. Not yet: one T776 per property, the CCA schedule, the personal-use part (enter the rental part only).
- [x] Other income (line 13000) and the TFSA over-contribution warning (src/lib/tax/tfsaExcess.js): with the TFSA room from CRA, 1% a month on the highest excess in each month, and RC243 by June 30; with only the year's limit, a softer note, since unused room of earlier years is unknown.
- [x] CSV in the T1 export options, next to PDF, XLSX, JSON and the summary PDF (`t1Csv` in `t1Return.js`: columns Section, Line, Description, Amount or entry, Note; UTF-8 with a byte-order mark so Excel reads it; tested in `t1-export.test.jsx`).

### 3. Phase 4: credits and benefits

Done 2026-12-26: the credits are in `src/lib/tax/credits.js`, kept in the draft as `credits`, on the Deductions tab. Provincial amounts are from the 2024 and 2025 Forms 428 (`PROVINCIAL_CREDITS` in rates.js); 2026 ones are indexed from 2025 until the 2026 forms come out. Tests: `tax-credits`.

- [x] Age amount (line 30100) and pension income amount (line 31400), federal and provincial (`AGE_AMOUNT`, `PROVINCIAL_AGE_PENSION` in rates.js). 2024 and 2025 provincial figures are from CRA's Forms 428 and their worksheets; 2026 ones are 2025's indexed by the T4127 factors, to check against the 2026 forms in January 2027. Nova Scotia 2024 has its supplement (max $5,606, not the $4,141 TaxTips showed). The "65 or older" box drives the age amount; it is not yet taken from the date of birth in the T1 details.
- [x] Own tuition (Schedule 11, line 32300) and its carry-forward, federal: only what brings federal tax to zero is used, the rest is shown to carry on. Student loan interest (line 31900), federal and provincial. Not yet: provincial tuition (several provinces ended theirs; ON(S11) and the like carry old amounts) and transfers to a parent.
- [x] Medical expenses (line 33099), federal and provincial thresholds from the Forms 428. Not yet: line 33199 (other dependants) and the refundable medical expense supplement.
- [x] Disability amount (line 31600) and transfer from a dependant (line 31800), federal and provincial. Not yet: the under-18 supplement and the caregiver amounts (line 30450 and others).
- [x] Eligible dependant (line 30400) and the home buyers' amount (line 31270, federal). The provincial spouse and eligible dependant amounts now come from every province's Form 428 (before, only Ontario had a provincial spouse amount). Donations (Schedule 9, line 34900) were already in the engine.
- [x] Moving expenses (line 21900) and support payments (line 22000), as typed. Child care (line 21400) was already a deduction; its T778 limits are not checked yet.
- [x] Canada workers benefit (Schedule 6, line 45300): single and family amounts, 27% phase-in over $3,000 of working income, 15% phase-out; an estimate (age 19+, not a full-time student, own working income only, no disability supplement).
- [x] Ontario's benefits from the return (`src/lib/tax/ontarioBenefits.js`, shown under the refund for Ontario): the Ontario Child Benefit (T4114's monthly maximum and threshold for each benefit year; 8% reduction from the Taxation Act, 2007, s. 104(5)) and the Ontario Trillium Benefit: sales tax credit, energy and property tax credit (from the rent or property tax asked in the Deductions tab's ON-BEN group, CRA's calculation sheets) and the Northern Ontario energy credit. Base years 2023 to 2025; later years use 2025's until CRA publishes them. Done 2026-12-26. Not yet: the senior homeowners' property tax grant, long-term care and reserve energy costs, shared custody, filling the ON-BEN form, and the other provinces' benefits.
- [x] BC family benefit and Alberta child and family benefit (`src/lib/tax/provincialBenefits.js`, under the refund in BC and Alberta), base years 2023 to 2025 from CRA's provincial program pages (the current one and its September 2025 and October 2024 copies on web.archive.org). BC: per child, the single parent's extra, 4% over each threshold, and the minimum between them. Alberta: the base component in a straight line from the lower threshold to nothing at the upper one (CRA: a partial benefit between them), and the working component at 15% of working income over $2,760 (alberta.ca). Done 2026-12-26. Not yet: the working component's reduction over the upper threshold (its rate is in Alberta's Personal Income Tax Act, which wasn't reachable: the page says it isn't estimated then), a spouse's working income, and the other provinces' and territories' benefits. The BC climate action tax credit was cancelled: its last payments were on April 4, 2025 (CRA's BC page).
- [x] GST/HST credit estimate: now the Canada Groceries and Essentials Benefit (renamed July 2026, 25% higher for 2026–2031), in `src/lib/tax/groceriesBenefit.js` with CRA's amounts by base year (2022–2025), shown under the refund. Not yet: shared custody, the provincial top-ups paid with it.

### 4. Phase 5: a return that can be filed

- [x] Fill CRA's official fillable T1 and Schedule 3 (done 2026-12-26, `src/lib/tax/craForms.js`, "CRA form" in the Lines window). The browser downloads the PDFs from canada.ca (it allows cross-origin reads) and fills them with pdf.js (unpdf, already used for previews); the numbers never leave the browser. CRA's PDFs are encrypted to allow form filling only, and pdf.js saves the fields as an incremental update, so CRA's form stays as it is. Every province's 2025 T1 package (5000-R, and 5001, 5006, 5009, 5010, 5011, 5012, 5014) has the same field names apart from Step 6's second page (Ontario calls it `Step6-Continued`, Yukon numbers two rows higher), handled in the map. Amounts go in as `52,345.   67` so the point sits at the box's cents divider, as on CRA's own printed figures. Checked by rendering every page in macOS PDFKit. Field names are from the 2025 forms: when CRA publishes the 2026 forms (January 2027), download them, run `CRA_PDF_DIR=<folder> npx vitest run tests/cra-forms.test.js`, and add 2026 to `CRA_FORM_YEARS`. Schedule 3 shows the net gain on line 13200 (shares and funds, with the T3 and T5 distributions): the sales go on line 4 (see below); lines 17400 and 17600 for the slips are still to come. 2024 is not supported: its T1 packages have other numbers.
- [x] Fill each province's Form 428 (needed to mail a paper return). Ontario (`on428FormFields` in craForms.js, form 5006-C) is mapped by hand: Part A's column, Part B and Part C line by line, with the health premium chart, so that line 90 is the engine's Ontario tax (line 42800). With it, the engine counts dependent children in Ontario's tax reduction (line 75, $544 each for 2025, for the higher net income spouse). The other 11 (5001-C NL, 5002-C PE, 5003-C NS, 5004-C NB, 5007-C MB, 5008-C SK, 5009-C AB, 5010-C BC, 5011-C YT, 5012-C NT, 5014-C NU) are filled from recipes in `form428Recipes.js`, built from each PDF's fields and printed labels (one entry per field: an engine amount, a T1 line, or "add lines", "minus", "multiply", "whichever is less" of the form's own lines) and evaluated by `form428FormFields`. Tests in `cra-forms.test.js` check, for every province over five cases (single, spouse with donations and medical, high income with dividends and disability, senior with pension, eligible dependant with tuition), that the credits line and the line for 42800 equal the engine's; the `CRA_PDF_DIR` test checks every field exists in CRA's real PDFs; NS and BC were checked by rendering. Done 2026-12-26.
  Left blank because the engine doesn't have them: caregiver, adoption, infirm dependants, tuition carried forward and transfers, tax on split income, minimum tax carryover, foreign tax credit, political contributions and the other provincial credits; NS, PE and NU young children amounts; SK's dependent child and senior supplement; MB's family tax benefit; YT's caregiver lines.
- [x] Provincial low-income tax reductions: NL, PE, NS and NB (`reduction: { kind: 'LOW' }` in rates.js, from each Form 428 for 2024 and 2025; 2026 uses 2025's until the 2026 forms are out). The claims (basic, spouse or eligible dependant, PE's age, NS and PE's children under 19) less a share of adjusted family net income over the base amount; with a spouse, the higher net income claims it. Also Nova Scotia's age tax credit ($1,000 at 65 with taxable income under $24,000). On the forms, `LOW_REDUCTION_FIELDS` in craForms.js fills the section by hand. Done 2026-12-26. Not yet: the unused part moving to the other spouse (NL, PE, NB), PE's age reduction for the spouse, and UCCB/RDSP amounts in adjusted family income.
- [x] Ontario's LIFT credit (ON428 line 85, code 62140, Schedule ON428-A, form 5006-A). Done 2026-12-26: `lift` in rates.js (5.05% of employment income up to $875, less 5% of adjusted net income over $32,500, or of family net income over $65,000 with a spouse, whichever cuts more; the same in 2024 and 2025, and 2025's figures for 2026 until that schedule is out). The engine takes it after the Ontario tax reduction and the foreign tax credit, never below zero, and `on428aFormFields` fills the schedule (Part A or Part B), downloaded with the return when the credit is claimed. Adjusted net income leaves out UCCB and RDSP amounts, which the engine doesn't have.
- [ ] Check the engine against real notices of assessment (needs the member's own). CRA has no worked T1 examples at the real rates: the Learn about your taxes exercise (canada.ca, educational-programs/completing-basic-return/exercise-completing-basic-return.html) uses simplified rates of 10% to 40% that it says differ from the return's, so it can't check the engine. The engine is checked instead by hand-worked figures from CRA's forms and calculation sheets in the tests, and by filling CRA's own Form 428s for all 11 provinces (tests/cra-forms.test.js).
- [x] Instalments (`src/lib/tax/instalments.js`, a note under the refund): net tax owing as CRA's calculation chart for instalment payments has it (line 21: tax less tax deducted and refundable credits, without the CPP and EI overpayments; the amount due adds CPP on self-employment), over $3,000 ($1,800 in Quebec). Says when the year's own instalments were due (over it in one of the 2 years before too, from their saved returns) and the next year's prior-year option in 4 parts on March 15, June 15, September 15 and December 15. Done 2026-12-26. Not yet: farmers and fishers (one payment on December 31, two thirds of the amount). The instalments paid go on line 47600 (Deductions, Payments to CRA) and count in the refund; the worksheet had that line as 47555, now fixed.
- [x] Part-year residents (`src/lib/tax/residence.js`, "Moved to or from Canada" in the Income tab): the dates of entry and departure (T1 page 1, on the worksheet and CRA's T1). Lines 30000, 30100, 30300, 30400, 31600, 31800 and 32600 are claimed for the days resident (each date counted as a day resident; 365 or 366 days), and the matching provincial amounts the same way (5009-PC and the other provinces' tax information, "Newcomers to Canada and emigrants"); in full when 90% or more of the non-resident part's net world income was Canadian (the canada.ca page for newcomers and emigrants). No Canada workers benefit (Schedule 6: resident throughout the year). Done 2026-12-26. Not yet: the caregiver amounts (30425, 30450) and 32400 aren't in the engine; the income itself is entered as the member works it out (world income while resident, Part I Canadian income otherwise); the GST/HST credit and CCB for newcomers (Form RC151, RC66) aren't estimated.
- [ ] Business income in more than one province (Form T2203). For now the Income tab asks whether some self-employment income was earned at a permanent establishment outside the province, and then says T2203 replaces Form 428 (also on the worksheet's line 42800): the estimate takes all of it as earned in the province of residence. Doing T2203 means each province's Form 428MJ (Part 4): tax on all income less that province's credits, times the share of income allocated to it (Part 1), with the residents-only dividend credit, reductions and adjustments for the share not allocated.

### 5. Smaller items

- [x] Desktop PDF preview was too small to read (the browser's viewer opened with a thumbnail sidebar): now drawn by the app, with its own thumbnails and zoom.
- [x] "Your numbers" sheet up to 640px wide on desktop (`PlanSheet` `wide`), so the fields sit two to a row.
- [x] T1 Step 1 came out blank when "Skip details" (an icon beside Continue) was pressed by mistake: Skip is now a labelled button, and lasts one export only.

- [x] Schedule 3: the sales on line 4 (shares and funds), with line 13199's total proceeds. One sale fills the row; several fill the totals with "See attached list (N sales)", and the CRA form download adds `Schedule-3-list-<year>.pdf` with each sale's date, security, quantity, proceeds, cost base and gain or loss (`schedule3ListPdf`). The sales come from the Investments tab's "Use these" in the brokerage calculator and are only used while their gains and losses still match the amounts on the tab. Done 2026-12-26. Not yet: the year acquired (the average-cost pool doesn't keep it), and lines 17400 and 17600 for the slips.
- [x] The Accounts page's RRSP room counts spousal RRSP deposits for the contributor, as the Tax page does (`src/lib/portfolio/spousalRrsp.js`): the spousal RRSPs in the member's name (by name, or marked on the Tax page) are left out, and what they paid into their spouse's spousal RRSP for the year (the Tax page's saved amount) is counted, each with a line saying so. Done 2026-12-26. Not yet: the Calculator page and the assistant's portfolio summary still count the old way.
- [ ] CCB tables: add base year 2026 (payments from July 2027) when canada.ca publishes it.
- [x] Ontario Child Benefit: shown with the Canada Child Benefit estimate, for Ontario (see `ontarioBenefits.js`).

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
