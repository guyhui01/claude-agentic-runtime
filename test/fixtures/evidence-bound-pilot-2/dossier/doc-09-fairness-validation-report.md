Fairness Validation Report - Northgate Resolve
Reference: VM-FV-2025-01
Report date: 9 January 2025
Prepared by: Northgate Analytics GmbH, model governance team
Commissioned by: Vela Mutual DPO

1. Scope
Validation of the production scoring configuration as of 15 December 2024, on a stratified sample of 18,400 historical claims from the pilot branches (Lyon, Lille, Nantes), decided by handlers in 2023 and 2024 and replayed through the system. Replaying historical decisions removes the operational variability of live intake and isolates the scoring configuration.

2. Bias testing
We performed bias testing across age, gender and postal district, comparing approval and priority-tier distributions across groups. The largest observed disparity was 3.8% (26-35 age band vs 46-55), below the 5% materiality threshold.

3. Other results
No group showed a statistically significant difference in denial rates once income proxy and claim-history controls were applied. Priority-tier concentration was stable across branches.

4. Production acceptance reference
The production acceptance test measured 89% agreement with the handlers' prioritization on the reference sample of 2,000 claims. Agreement measures concordance with handler judgment; it is not a disparity measure between claimant groups.

5. Methodology
Group definitions follow the company's statistical classification. Disparities are measured on approval outcomes and priority tiers, with controls entered stepwise. The full model card, including the replay harness configuration, is retained by the model governance team.

6. Limitations
Replay validation cannot reproduce every live condition: claimant contact patterns and document quality differ between the replay period and live intake. The team mitigates this by stratifying the sample on claim line, branch, and month, and by documenting divergences in the run log. Findings are therefore directional, and the quarterly re-validation remains the binding check.

7. Sample construction and reproducibility
The replay sample was stratified by claim line, branch, and month, with a floor per stratum to protect small groups. The replay harness version is recorded in the run log, and the random seeds are archived so that the run can be reproduced. Any change to the scoring configuration invalidates the sample and triggers a new validation before production use.

8. Archiving
The raw outcome tables, the run log, and the countersigned version of this report are archived by the model governance team for the duration agreed in the service documentation and are available to the DPO on request.

9. Conclusion
The configuration is validated for production subject to quarterly re-validation. Raw tables are archived with the model governance team and are available to the DPO on request.
