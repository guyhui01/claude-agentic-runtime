Northgate Resolve - Security and Architecture Whitepaper
Northgate Analytics GmbH - Document NGA-SW-2025-02 - Version 2.1

1. System overview
Northgate Resolve scores incoming claims and orders the handling queue. The scoring engine is supplied under licence by a third party and integrated by Northgate; the licence terms do not permit a technical description of its internals in this document. The optional generative correspondence module is not part of the Customer's configuration.

2. Hosting
The Service and its database are hosted in Amsterdam, the Netherlands. Backups are replicated to Frankfurt, Germany. Both facilities are ISO 27001 certified and audited annually.

3. Sub-processors
Sub-processor | Location | Function
Northgate Support Services | Manila, Philippines | read-only access to the production database for level-2 incidents
This access is a transfer to a third country and is covered by the European Commission's standard contractual clauses.

4. Data handling
Claim content is processed only to produce the score and the handling order; it is not used for model training. Backups are retained for thirty-five days and then rotated. Claim data is never copied into development or test environments; synthetic data is used for engineering work.

5. Security program
Encryption in transit (TLS 1.3) and at rest (AES-256). Role-based access with quarterly recertification; access rights follow the handler's function and branch. An independent penetration test is performed annually; the most recent report is available to deployers under NDA.

6. Business continuity
A disaster recovery exercise is run each year; the most recent exercise confirmed the restoration objectives. Backup rotation follows the schedule in the operations runbook.

7. Incident management
Incidents are classed by severity. Severity-one incidents trigger continuous response until resolution and notification to the Customer. Lower severities are handled within the standard service windows. Incident records are kept by the Northgate service management office and are available to the Customer on request.

8. Personnel security
Production access is limited to staff with a documented need; joiners, movers, and leavers are processed within the standard timelines. Confidentiality undertakings are renewed annually. Sub-processor personnel are subject to equivalent checks under the sub-processing agreement.

9. Organisational measures
Northgate personnel with production access undergo background checks and annual confidentiality training. Access to the production database by the Manila sub-processor is read-only, time-boxed per incident, and logged.

10. Change management
Changes to the production configuration follow the vendor's change management process: impact assessment, approval by the change board, staged deployment, and a rollback path. Deployers are notified of material changes through release notes and the quarterly review.

11. Document control
This whitepaper is reviewed at least annually. Version 2.1 supersedes version 2.0 of June 2025. Comments are welcome through the account manager.
