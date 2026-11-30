# Appraisal

At the bottom of the **Tables** tab, the appraisal weighs what the lines cost against what they bring, year by year, discounted to today. The design is in [ADR-0045](../adr/0045-appraisal.md).

## What it counts

- **Costs** from the [cost tables](cost-tables.md): construction, spread evenly over the construction years; each asset class (civil works; track, power and signalling; vehicles) bought again at the end of its life; the value left at the end of the period returned in the last year; and the operating cost every year.
- **Fare revenue** from the [fare revenue table](fare-revenue.md), after the cost of collecting fares.
- **Users' benefit** from the [demand model](demand-model.md): what public transport is worth to the trips, compared with the same trips with no public transport (time, comfort and money, valued with the model's value of time). Pick a run for ridership in the Demand section; runs made before the appraisal existed need running again.
- **Car-km saved**, from the same comparison, times the external costs of a car-km: climate, air pollution, noise, accidents and congestion.
- **GDP growth** from agglomeration, from the [benefit tables](benefit-tables.md). Earnings, land values and spending impacts stay out, so nothing is counted twice.

## Results

- **ENPV, ERR and benefit-cost ratio**: every benefit to society against the costs, at the social discount rate (by the World Bank income group of the project's country: 3.0 % high income, 6 % upper-middle income or unknown, 8 % lower-middle and low income; set your country's rate if it has one). The high-income rate falls to 2.5 % after year 30 and to 2.25 % after year 75, counted from the start of works, as in the UK Green Book since 2026; set the two steps to 0 for one rate throughout. The settings name the rates of the main guides.
- **FNPV and FIRR**: the operator's view, fares against costs, at the financial discount rate.
- **Core results and results with wider benefits**: GDP growth from agglomeration is the least certain benefit, and the EU guide and US DOT leave it out. The results therefore show two benefit-cost ratios and two ENPVs: **core**, with users' benefit, fares and external costs, and the one **with wider benefits**, which adds GDP growth (UK TAG and Australia's ATAP show both). Low, medium and high for each.
- **Value for money category**: next to the benefit-cost ratio with wider benefits, in the UK Department for Transport's categories: very poor below 0, poor below 1, low from 1, medium from 1.5, high from 2 and very high from 4. The thresholds are values you can change. A category is a label for the ratio, not a decision.
- **What the ratio divides by**: all economic costs (the default; EU guide and US DOT), or the **net cost to government**, which takes the fare revenue off the benefits and off the costs (UK TAG). Choose under Appraisal settings. The ENPV is the same either way.
- **Optimism bias**: early cost estimates of transport projects have been too low on average. Set the project's **design stage** under Appraisal settings: concept, outline design (the default) or detailed design with a risk assessment. The stage adds an uplift to construction and renewals in the economic results: 56 %, 33 % and 0 % for rail, tram, ropeway and ferry projects, 46 %, 23 % and 0 % for bus projects (UK TAG unit A1.2). The benefits against costs table shows the base estimate and the uplift as two rows, and the construction cost at the 10th, 50th, 80th and 90th percentile of the draws. The uplift is not the contingency of the cost tables, which covers the known risks of the estimate; the operator's view (FNPV, FIRR) leaves the uplift out.
- Per line, per mode and for all lines, with low, medium and high from 200 random draws over the ranges of the values. The timeline, the discount rates and the conversion factor stay as you set them.
- A **year-by-year** cash flow and the **present values** of each item.

## Sensitivity

- The **tornado chart** shows how far the ENPV moves when one value goes to its low or its high. Hover a bar for the numbers, or open the table under it.
- **Switching values** tell how much an item can change before the ENPV reaches 0.
- **Standard tests**: construction cost +20 % and +40 %, ridership −20 %, opening two years later, operating cost +10 %, an appraisal period of 60 years (UK TAG; the default of 30 follows the EU guide and most development banks), and the result at the discount rates other guides ask for (5 % EU guide for cohesion countries, 7 % US DOT, 9 % Asian Development Bank), each as one rate for every year, so you can see whether the result depends on the rate. **High** and **low economic growth** change two things that move together: ridership grows 0.5 percentage points a year faster or more slowly, and so does the value of time (the value of time figure follows UK TAG's uncertainty toolkit; the ridership figure is an estimate, and both can be changed). The Monte Carlo run draws the two independently, so it does not show this joint case.

## Multi-criteria analysis

The lines are ranked by a weighted sum of criteria: ENPV, boardings a year, jobs, schools and universities, and hospitals and clinics reachable (gain per resident), and construction cost. Each criterion scores 0 for the worst line and 100 for the best. The ENPV criterion uses the ENPV with wider benefits; a setting switches it to the core ENPV. Change the weights, or **Add a criterion** of your own, name it, say whether higher or lower is better, and score each line.

## Settings

Every value can be changed under **Appraisal settings**, or in Project preferences → All parameters → Appraisal: construction and appraisal periods (per mode), discount rates, the conversion factor, asset lives, the growth of the value of time and the external costs of a car-km. Setting a value replaces the medium; low and high move with it.
