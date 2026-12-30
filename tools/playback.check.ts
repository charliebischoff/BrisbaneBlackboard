/**
 * Headless checks for `src/lib/playback.ts`, plus the small helpers beside it.
 * Same arrangement as the other check files: esbuild + node, no test framework.
 *
 *   npm run check:playback
 */
import {
  ballAt, buildTimeline, drawnTransfer, durationOf, substituteInPlay, flipPlay, formationAt, hasActions, holderAt, isDrawable, isSameFormation, linesAt, playersAt, readyPlay,
} from '../src/lib/playback'
import { pathLength, pointsUpTo } from '../src/lib/routeGeometry'
import { sortByName, suggestPlayName } from '../src/lib/storage'
import type { Play } from '../src/types'

let failures = 0
function check(name: string, cond: boolean, detail?: unknown) {
  if (cond) console.log(`  ok   ${name}`)
  else {
    failures++
    console.log(`  FAIL ${name}`, detail === undefined ? '' : JSON.stringify(detail))
  }
}
const eq = (name: string, a: unknown, b: unknown) =>
  check(name, JSON.stringify(a) === JSON.stringify(b), { got: a, want: b })
const P = (x: number, y: number) => ({ x, y })
const near = (a: { x: number; y: number } | null, b: { x: number; y: number }) =>
  !!a && Math.hypot(a.x - b.x, a.y - b.y) < 0.01

/** A cuts, A passes to B, B carries it on, and a pen mark finishes it. */
const raw = {
  id: 'p', name: 'Horns', createdAt: '', updatedAt: '', courtType: 'half', isFormationOnly: false,
  players: [
    { id: 'a', number: 1, team: 'offense', x: 100, y: 100 },
    { id: 'b', number: 0, team: 'offense', x: 300, y: 100 },
  ],
  routes: [
    { playerId: 'a', segments: [{ type: 'carry', points: [P(100, 100), P(100, 200)], seq: 4 }] },
    { playerId: 'b', segments: [{ type: 'carry', points: [P(300, 100), P(300, 200)], seq: 7 }] },
  ],
  ballTransfers: [{ fromId: 'a', toId: 'b', points: [P(125, 200), P(275, 100)], seq: 5 }],
  marks: [{ id: 'm', points: [P(200, 50), P(240, 50)], seq: 9 }],
  ballHolderId: 'b', ballOffset: P(-25, 0),
} as unknown as Play
const play = readyPlay(raw, P(27, 0))
const tl = buildTimeline(play)
const at = (t: number) => playersAt(play, tl, t).map(({ x, y }) => P(x, y))

console.log('\n1. the timeline is one action at a time, in drawing order')
eq('order', tl.map((e) => e.kind), ['move', 'transfer', 'move', 'mark'])
check('windows meet end to end', tl.every((e, i) => i === 0 ? e.tStart === 0 : e.tStart === tl[i - 1].tEnd))
check('and fill the clock', Math.abs(tl[3].tEnd - 1) < 1e-9)
check('a pass is quicker than a cut of similar length', tl[1].tEnd - tl[1].tStart < tl[0].tEnd - tl[0].tStart)
eq('an empty play has an empty timeline', buildTimeline({ courtType: 'half', routes: [], ballTransfers: [], marks: [] }), [])
check('duration grows with the play', durationOf(tl) > durationOf(tl.slice(0, 2)))
check('duration is never zero', durationOf([]) > 0)
{
  const scribble = Array.from({ length: 60 }, (_, i) => P(i % 2 ? 400 : 50, 20 + i * 5))
  const busy = buildTimeline({ ...play, marks: [{ id: 's', points: scribble, seq: 6 }] })
  eq('a huge scribble takes no time from the cuts', busy.filter((e) => e.kind === 'move').map((e) => e.seconds), tl.filter((e) => e.kind === 'move').map((e) => e.seconds))
  check('and is itself brief', busy.find((e) => e.kind === 'mark')!.seconds <= 0.9)
  const many = buildTimeline({ ...play, marks: [], ballTransfers: [], routes: [{ playerId: 'a', segments: Array.from({ length: 60 }, (_, seq) => ({ type: 'motion' as const, points: [P(100, 100), P(110, 100)], seq })) }] })
  check('no cut is ever a blink, however long the play', many.every((e) => (e.tEnd - e.tStart) * durationOf(many) >= 0.599))
}

console.log('\n2. players')
eq('start formation at 0', at(0), [P(100, 100), P(300, 100)])
eq('end formation at 1', at(1), [P(100, 200), P(300, 200)])
check('B waits while A cuts', near(at(tl[0].tEnd / 2)[1], P(300, 100)))
check('A is halfway at half of A\'s window', near(at(tl[0].tEnd / 2)[0], P(100, 150)))

console.log('\n3. ball and possession')
check('starts in A\'s hands, not the final holder\'s', near(ballAt(play, tl, 0, 8), P(125, 100)), ballAt(play, tl, 0, 8))
check('travels with A', near(ballAt(play, tl, tl[0].tEnd / 2, 8), P(125, 150)))
check('is midway during the pass', near(ballAt(play, tl, (tl[1].tStart + tl[1].tEnd) / 2, 8), P(200, 150)))
check('ends with B', near(ballAt(play, tl, 1, 8), P(275, 200)))
eq('holder before and after', [holderAt(play, tl, 0), holderAt(play, tl, 1)], ['a', 'b'])
{
  let worst = 0
  for (let i = 1; i <= 2000; i++) {
    const a = ballAt(play, tl, (i - 1) / 2000, 8)!, b = ballAt(play, tl, i / 2000, 8)!
    worst = Math.max(worst, Math.hypot(a.x - b.x, a.y - b.y))
  }
  check('never jumps', worst < 2, worst)
}

console.log('\n4. a ball on the floor')
{
  const inbound = readyPlay({
    ...raw,
    routes: [{ playerId: 'a', segments: [{ type: 'motion', points: [P(100, 100), P(180, 30)], seq: 1 }] }],
    ballTransfers: [
      { fromId: 'a', toId: null, points: [P(125, 100), P(200, 10)], seq: 0 },
      { fromId: null, toId: 'a', points: [P(200, 10), P(205, 30)], seq: 2 },
    ],
    marks: [], ballHolderId: 'a', ballOffset: P(25, 0),
  } as unknown as Play, P(27, 0))
  const t2 = buildTimeline(inbound)
  const mid = (t2[1].tStart + t2[1].tEnd) / 2
  check('lies still while the player walks over', near(ballAt(inbound, t2, mid, 8), P(200, 10)))
  eq('belongs to nobody meanwhile', holderAt(inbound, t2, mid), null)
  const f = formationAt(inbound, t2, mid, 8)
  check('and a board taken from there keeps it on the floor', f.ballHolderId === null && near(f.ballLoosePos, P(200, 10)))
}

console.log('\n5. lines appear as they are drawn')
eq('none at the start', linesAt(play, tl, 0, 8), { routes: [], ballTransfers: [], marks: [] })
{
  const half = linesAt(play, tl, tl[0].tEnd / 2, 8)
  check('the live line reaches exactly as far as its player', near(half.routes[0].segments[0].points.at(-1)!, P(100, 150)))
  eq('later ones are still absent', [half.routes.length, half.ballTransfers.length, half.marks.length], [1, 0, 0])
  const all = linesAt(play, tl, 1, 8)
  eq('all there at the end, whole', [all.routes, all.ballTransfers, all.marks], [play.routes, play.ballTransfers, play.marks])
  const two = linesAt(play, tl, 1, 8, 2)
  eq('the limit keeps the newest', [two.routes.map((r) => r.playerId), two.ballTransfers.length, two.marks.length], [['b'], 0, 1])
}
check('pointsUpTo is proportional to length', Math.abs(pathLength(pointsUpTo([P(0, 0), P(30, 0), P(30, 70)], 0.5)) - 50) < 1e-9)

console.log('\n6. drawing on from a moment of a play')
{
  const start = formationAt(play, tl, 0, 8)
  eq('from the start: A has it', start.ballHolderId, 'a')
  check('at A\'s own offset', near(start.ballOffset, P(25, 0)), start.ballOffset)
  const flight = formationAt(play, tl, (tl[1].tStart + tl[1].tEnd) / 2, 8)
  check('mid-pass: back with the thrower, not in mid-air', flight.ballHolderId === 'a' && flight.ballLoosePos === null)
}

console.log('\n7. flipping, and records off disk')
for (const axis of ['horizontal', 'vertical'] as const) {
  eq(`${axis} twice is the original`, flipPlay(flipPlay(play, axis), axis), play)
  const f = flipPlay(play, axis)
  const b = ballAt(play, tl, 0.4, 8)!
  const want = axis === 'horizontal' ? P(474 - b.x, b.y) : P(b.x, 339 - b.y)
  check(`${axis}: the ball mirrors throughout`, near(ballAt(f, buildTimeline(f), 0.4, 8), want))
}
check('a good play is drawable', isDrawable(raw))
check('one with no optional fields is too', isDrawable({ id: 'x', players: [], routes: [] } as unknown as Play))
for (const [name, bad] of Object.entries({
  'id only': { id: 'x' },
  'no segments': { ...raw, routes: [{ playerId: 'a' }] },
  'a null point': { ...raw, marks: [{ id: 'm', points: [null] }] },
  'an unknown court': { ...raw, courtType: 'toString' },
  'an empty throw': { ...raw, ballTransfers: [{ points: [] }] },
}))
  check(`damaged (${name}) is refused, not thrown on`, !isDrawable(bad as unknown as Play))
check('a mark counts as something to watch', hasActions({ routes: [], ballTransfers: [], marks: [1] }))
check('a route emptied by undo does not', !hasActions({ routes: [{ playerId: 'a', segments: [] }], ballTransfers: [], marks: [] }))

{
  const sub = { id: 'c', name: 'Cee', number: 7, position: '' }
  const s = substituteInPlay(play, 'a', sub)
  eq('a sub takes over spot, route and passes', [s.players[0].id, s.players[0].x, s.routes[0].playerId, s.ballTransfers[0].fromId], ['c', 100, 'c', 'c'])
  check('someone already in it changes nothing', substituteInPlay(play, 'a', { ...sub, id: 'b' }) === play)
  eq('the floor stays the floor', substituteInPlay({ ...play, ballTransfers: [{ fromId: 'a', toId: null, points: [P(1, 1), P(2, 2)], seq: 1 }] }, 'a', sub).ballTransfers[0].toId, null)
  const edge = drawnTransfer({ fromId: 'a', toId: null, points: [P(-6, 100), P(200, 100)], seq: 1 }, 'half', 8)
  check('a pass from the edge is drawn from where the ball is seen', edge.points[0].x === 20 && edge.points[1].x === 200)
}

{
  const at = { players: play.players, ballHolderId: 'a', ballOffset: P(20, 0), ballLoosePos: null }
  const loose = (p: { x: number; y: number }) => ({ ...at, ballHolderId: null, ballLoosePos: p })
  const moved = (by: number) => ({ ...at, players: at.players.map((p, i) => (i ? p : { ...p, x: p.x + by })) })
  check('same formation, whatever the order', isSameFormation(at, { ...at, players: [...at.players].reverse() }))
  check('rounding is not a move', isSameFormation(at, moved(0.05)))
  check('a nudged player is', !isSameFormation(at, moved(5)))
  check('so is a missing one', !isSameFormation(at, { ...at, players: at.players.slice(1) }))
  check('so is the ball changing hands', !isSameFormation(at, { ...at, ballHolderId: 'b' }))
  check('or being put down, or moved on the floor', !isSameFormation(at, loose(P(5, 5))) && !isSameFormation(loose(P(5, 5)), loose(P(50, 5))))
}

console.log('\n8. names')
const named = (...names: string[]) => names.map((name) => ({ name }) as Play)
eq('alphabetical, numbers in order, case ignored',
  sortByName(named('Play 10', 'zipper', 'Horns', 'Play 2', 'elbow')).map((p) => p.name),
  ['elbow', 'Horns', 'Play 2', 'Play 10', 'zipper'])
eq('first free number', suggestPlayName(named('Play 1', 'play 2', 'Play 4')), 'Play 3')

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`)
process.exit(failures === 0 ? 0 : 1)
