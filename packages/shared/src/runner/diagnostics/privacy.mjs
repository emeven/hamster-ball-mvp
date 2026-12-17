// Peer archives are untrusted. Reject unknown fields and free text, including
// arbitrary error messages. User notes are local and never enter this channel.
import {clues,idPattern} from './index.mjs'
const fields = new Set(`mark incidentId t round role sessionId tick received receivedGameTime requested
  simTime manual clue meta roomId placement commit source layoutDigest seed configuration mode
  version configVersion modules finish gap maxGap digest logSchemaVersion protocolVersion buildVersion
  environment graphics width height dpr orientation hidden start offset waitMs coverage end from to
  reason dropped preShort postShort sampleHz skippedFramesRound criticalSampling rows phase resume
  kind local serverTime n type snapshotTick snapshotAge authoritative x y s vx speed target lastLane
  direction remaining vy pose remainingMs crouches depth hp hits protectedMs cursor pending ack A B
  executedAt last syncing issued queued at rtt lower upper delta age jitter predicted display obstacle
  progress projection ballX ballY camera fov replayStart replayEnd steps commands omitted replayMs
  renderMs dt action raw seq recognized roleOK sent status count effect when origin submittedAt id rule
  sealedOnArrival effectiveAt sealedThrough sealedTick dx dy event eventId correction cause before
  after distance duration suppressed lateMs frames fps p95 p99 fast over50 over100 touchStartMs
  object key points score energy combo path result previous expires until protectedUntil multiplier clearance
  generation startTime group error observerError`.split(/\s+/))
const words = new Set(`A B host joiner clientA clientB LEVEL-002-drill LEVEL-002-full LEVEL-002-sample drill
  full sample fixed-1 GD-003-1.1 v3 V0.3-diag.1 Canvas landscape portrait complete all countdown PHASE
  snap RX run SNAP ping TX pong CLOCK probe info running FRAME input right keyboard ArrowRight INPUT
  sent PENDING steer predicted EFFECT ACTION_FRAME replayed forward ack received ACK COMPARE executed
  event EVENT sealed up left ArrowLeft jump snapshot smooth CORRECTION projected ANOMALY MARK rejected
  late reject instant PERF down drop crouch land recover LONG_FRAME ArrowUp ArrowDown KeyA KeyD KeyW
  KeyS swipe touch pen mouse program ready swap join leave diag sync disconnect error lost won paused
  waiting connecting role phase action clock order round seq dead close reset buffered buffer extend hit
  protected low wall bar caught broken finish timeout pagehide checkpoint resource javascript unhandledrejection
  websocket server webglcontextlost ERROR REPLAY IGNORED LOSS STOP VISIBILITY LONG_TASK NO_FRAME
  cancel below-threshold repeat old-snapshot ack-cap action-cap unobserved future filtered-old replay
  seed fork risk safe miss near team break warning burst item shield magnet double bomb
  generation pause-void baselineAck planAck budget recalibrate clockConflict syncing offline authoritative`.split(/\s+/).concat(clues,['WebGL 2','']))
const code = /^(?:[WLB-]{3}|\d{2}-\d+(?::[012])?|(?:forward:|reject:)?[AB]\d{1,16}(?::(?:clock|late|role|seq|action|round|phase|generation|pause-void|order))?)$/
export function safePeer(value,key='',depth=0) {
  if (depth>12) return false
  if (value==null || typeof value==='boolean' || Number.isFinite(value)) return true
  if (typeof value==='string') {
    if (['roomId','incidentId','sessionId'].includes(key)) return idPattern.test(value)
    if (['layoutDigest','digest'].includes(key)) return /^[0-9a-f]{8}$/.test(value)
    if (key==='key') return /^(?:(?:seed|miss)\/s\d{1,3}|item\/p\d{1,2}|(?:team|fork|burst|warning)\/\d{1,2}|(?:shield|near|break)\/(?:p\d{1,2}|\d{2}-[12]:[012]))$/.test(value)
    if (key==='object' || key==='obstacle') return /^[sp]\d{1,3}$/.test(value) || code.test(value)
    if (key==='reason' && value==='outside pickup volume') return true
    if (key==='commit') return /^[0-9a-f]{40}$/.test(value)
    return words.has(value) || code.test(value)
  }
  if (typeof value!=='object') return false
  if (Array.isArray(value)) return value.every(x=>safePeer(x,key,depth+1))
  return Object.keys(value).every(k=>fields.has(k) && safePeer(value[k],k,depth+1))
}
