# 0023 — Schedules for untrusted plugins

**Status: Accepted** (31 October 2026), **to be built** with the first untrusted plugin that needs one. Dimitri chose on
31 October 2026 to settle the limits now and build later, in line with decision 0010 point 3 (each capability built with
its first user). It opens one item of [0007](0007-trusted-and-untrusted-plugins.md)'s "what it does not get, for now"
list, as that point allows: schedules.

## Context
Only trusted plugins have schedules ([0010](0010-services-shade-gives-plugins.md) point 14). An untrusted plugin runs
in the `workerd` sandbox only when something calls it: a visitor on one of its public routes, a hook it hears (a
scheduled publish reaches it on the worker container role too), or SHADE's own health check (`GET /__shade/health`,
[0010](0010-services-shade-gives-plugins.md) point 23). Some plugins an agency would happily run untrusted need timed
work: refreshing a cache of an outside service's data every hour, sending the admins a weekly digest, tidying their
own kv. Without schedules they must be trusted, or wait for a visitor to wake them.

Timed work is a new kind of power for code SHADE does not trust: it runs with nobody's request behind it, so its cost
and its outside calls are SHADE's to bound, not a visitor's to cause.

## Decision
1. **The `schedule` capability opens to untrusted plugins**, with the limits below. A sandbox package declares its
   schedules in its manifest (`"schedules": [{ "name": "refresh-cards", "intervalMinutes": 60 }]` or with `"cron"` and an
   optional `"timeZone"`); each is a line of the consent ("every hour: refresh-cards"), so a new or more frequent one asks
   the admin again. Trusted plugins keep [0010](0010-services-shade-gives-plugins.md) point 14 unchanged.
2. **How a run happens.** The worker container role's `Scheduler` (point 16 of 0010), with its Redis lease per due time,
   calls the plugin's sandbox at `POST /__shade/schedules/<name>`, as it calls `/__shade/health`. The sandbox answers
   when the run is done. A due time is skipped while the previous run of that schedule goes on, and while the plugin
   or the untrusted-plugins switch is off.
3. **Limits.**
   - At most every 15 minutes, by interval or cron (a cron that can fire more often is refused at upload).
   - At most 5 schedules per plugin.
   - One run of a schedule at a time; the plugin's runs share its one sandbox process and its heap cap.
   - 10 seconds a run, as any call into the sandbox ([0007](0007-trusted-and-untrusted-plugins.md)); past it the run is
     abandoned and counts as failed. The watchdog applies as always.
   - Nothing beyond what the plugin has already: its kv, its declared hosts through the egress, reading published
     content, and emailing the instance's admins, each with the bridge's own limits and its rate limit per plugin.
4. **What admins see.** Each schedule is on the consent and the Plugins page. How each run ended counts on the plugin's
   health card, as trusted plugins' schedules do; a failed run is in the error log as source `plugin:<name>`.
5. **To be built** with its first user: the manifest field in the sandbox package format (format 1 gains it; packages
   without it are unchanged), the scheduler calling the sandbox, the consent lines and the tests below.

## Rejected alternatives
- **Waiting for a visitor** (doing timed work on the next public request): unpredictable, slows that visitor's request,
  and never happens on a quiet site.
- **Untrusted processes** (a long-running loop): a process is the opposite of the sandbox's short calls and would need a
  supervisor in the sandbox; schedules give the same use within limits that already exist.
- **No limit beyond the sandbox's own**: a schedule every minute from many plugins would keep the worker busy for code
  nobody trusts; 15 minutes covers caches and digests.
- **Building it now, before an untrusted plugin needs it**: decision 0010 point 3; the limits are settled here so the
  build is one pull request when one does.

## Threat model
| Threat | Mitigation | Test (when built) |
| --- | --- | --- |
| An untrusted plugin using schedules to run more often or longer than allowed | 15 minutes at least, 5 schedules, one run at a time, 10 seconds a run, refused at upload or abandoned | the scheduler test: "calls an untrusted plugin's schedule in its sandbox no more often than allowed, and abandons a run past 10 seconds" |
| A schedule reaching what the plugin may not | It runs in the sandbox with the bridge's checks: only its kv, declared hosts, published content and the admins' email | the sandbox test: "a scheduled run has the same bridge as a request, and no more" |
| A schedule running while the plugin, or untrusted plugins, are off | Due times skipped while either is off | the scheduler test: "skips an untrusted plugin's schedules while it or the untrusted-plugins switch is off" |
| A new schedule added without the admin knowing | Each schedule is a consent line; a new one asks again | the consent test: "asks again for an untrusted plugin's new or more frequent schedule" |

## Consequences
- Untrusted plugins can keep caches fresh and send digests without becoming trusted.
- The worker container role calls into the sandbox on a timer; the sandbox runs in every container role already, so
  nothing new needs deploying.
- 0007's "what it does not get, for now" loses schedules once built; it is amended in that pull request.

## Revisit when
- An untrusted plugin needs schedules more often than every 15 minutes, or runs longer than 10 seconds.
- Untrusted plugins get queues ([0010](0010-services-shade-gives-plugins.md) point 19), which may suit some timed work
  better.
