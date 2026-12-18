# Independent services: stability and recovery

API and Realtime remain separately deployed and independently authenticated. No
process-to-process dependency, periodic synthetic traffic, or paid service is
introduced. Do not change the Firebase deletion/room authorization policy to
keep a connection alive.

## Admission and temporary failures

- API: at most 64 Firebase Auth verifications and 64 tracked Firestore service
  operations at a time. Verification has a five-second caller deadline. Chat
  history, participant listings and diagnostic Firestore reads have a ten-second
  caller deadline. The actual pending work retains its admission slot until it
  settles; no claim of Firebase cancellation is made. Mutation operations are
  not automatically retried or timed out by this read-only mechanism. Legacy
  room-code assignment remains transactional; room listing serializes in groups
  of four and waits for outstanding work even when a query fails.
- Realtime: up to 32 concurrent handshakes, separate bounded Firebase
  authorization read budgets (96 account marker reads and 64 other reads).
  Existing protected-event admission (2 per socket, 64 per server) remains.
  Temporary Auth/network/quota errors return authorization unavailable rather
  than invalid credentials. Room snapshot requests allow eight immediate
  requests and recover one token every 500 ms, with no queue. Normal presence,
  revocation, signaling and chat events are unchanged.

These are conservative admission limits, not measured participant capacity.
Capacity warnings (`auth_admission_saturated`, `firestore_admission_saturated`,
`authorization_read_saturated`) are rate-limited to one per minute per pool;
they contain counts but no user IDs, tokens or room data.

## Diagnose a 503

1. Verify both independent `/health` endpoints and the live commit in Render.
2. Check Events for restarts, failed health checks or failed deployments;
   correlate timestamps with CPU, RSS and application logs. A provider-generated
   503 may occur before Express sees the request.
3. If only API is unavailable, verify that existing Realtime sessions remain
   connected. If Firebase is unavailable, authorization must fail closed;
   do not mislabel this as an invalid user or remove membership in response.
4. Render Free can stop an idle service after 15 minutes and waking it can take
   approximately one minute. Two services can be in different lifecycle states.
   Code cannot promise continuous service under that hosting constraint.
5. Validate both deployment IDs after merging, then use isolated test rooms
   to exercise simultaneous admissions, reconnecting after a real offline period,
   and long-running voice/video + chat. Do not generate artificial traffic to
   force the free instances to stay awake.

Reference: https://render.com/docs/free and https://render.com/docs/health-checks
