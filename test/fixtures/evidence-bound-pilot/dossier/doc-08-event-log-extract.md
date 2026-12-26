# Tamarsk Select: event log export

Site: GHE (Ghent). Period: 10 February 2026, 01:00 to 09:00 UTC. Exported on 19 March 2026 by u.0102.
Filter: job GHE-PICK-2602. Fields: time, application, event, detail, actor.
Actor is the user account, or SYS when the application acts by itself.

```text
2026-02-10T01:14:07Z  A-0047713  RECEIVED     channel=web                 SYS
2026-02-10T01:14:11Z  A-0047713  SCORED       score=74                    SYS
2026-02-10T01:52:36Z  A-0047716  RECEIVED     channel=web                 SYS
2026-02-10T01:52:40Z  A-0047716  SCORED       score=28                    SYS
2026-02-10T01:52:41Z  A-0047716  STATUS       new>rejected rule=GHE-R2    SYS
2026-02-10T01:52:47Z  A-0047716  MESSAGE      template=NEG-02 lang=nl     SYS
2026-02-10T03:20:15Z  A-0047721  RECEIVED     channel=agency              SYS
2026-02-10T03:20:22Z  A-0047721  SCORED       score=55                    SYS
2026-02-10T04:41:02Z  A-0047724  RECEIVED     channel=web                 SYS
2026-02-10T04:41:06Z  A-0047724  SCORED       score=17                    SYS
2026-02-10T04:41:06Z  A-0047724  STATUS       new>rejected rule=GHE-R2    SYS
2026-02-10T04:41:13Z  A-0047724  MESSAGE      template=NEG-02 lang=fr     SYS
2026-02-10T06:08:50Z  A-0047730  RECEIVED     channel=web                 SYS
2026-02-10T06:08:54Z  A-0047730  SCORED       score=81                    SYS
2026-02-10T07:32:19Z  A-0047713  OPENED       tab=recommended             u.0417
2026-02-10T07:36:44Z  A-0047713  STATUS       new>contacted               u.0417
2026-02-10T07:38:02Z  A-0047730  OPENED       tab=recommended             u.0417
2026-02-10T07:41:30Z  A-0047730  STATUS       new>contacted               u.0417
2026-02-10T07:55:12Z  A-0047721  OPENED       tab=all                     u.0422
2026-02-10T07:58:37Z  A-0047721  STATUS       new>rejected                u.0422
2026-02-10T07:58:41Z  A-0047721  MESSAGE      template=NEG-01 lang=nl     SYS
2026-02-10T08:15:03Z  A-0047738  RECEIVED     channel=web                 SYS
2026-02-10T08:15:07Z  A-0047738  SCORED       score=31                    SYS
2026-02-10T08:15:08Z  A-0047738  STATUS       new>rejected rule=GHE-R2    SYS
2026-02-10T08:15:14Z  A-0047738  MESSAGE      template=NEG-02 lang=nl     SYS
```

25 lines. End of export.
