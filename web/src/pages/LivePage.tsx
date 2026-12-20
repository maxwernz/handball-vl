import { useRef, useState } from 'react';
import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import { refreshLive } from '../lib/liveRefresh.ts';
import { Icon } from '../components/Icon.tsx';
import { Link } from 'react-router';
import type { Game, MatchEvent } from '../../../shared/types.ts';
import { useLiveSchedule, useMeta } from '../api.ts';
import { GENDER_LABEL, genderLookup, leagueGender, splitByGender, setGender, useGender } from '../lib/gender.ts';
import { storage } from '../lib/storage.ts';
import { TeamLogo } from '../components/TeamLogo.tsx';
import { Empty, ErrorBox, Loading, LiveBadge, Section, TextLink, useChanges } from '../components/ui.tsx';
import { colorStyle, useTeamColors } from '../lib/colors.ts';
import { formatTime, leagueLabel } from '../lib/format.ts';
import { applyTickerResult, liveScore, useConference, type LiveGame } from '../lib/liveTicker.ts';

/** Break between the halves, to place events of different games on one time line. */
const HALFTIME_MS = 15 * 60_000;

function ScoreCard({ game, ticker, league }: { league: string; game: Game; ticker: LiveGame | undefined }) {
  const score = liveScore(game, ticker) ?? game;
  const status = applyTickerResult(game, ticker).status;
  const live = status === 'live';
  const goals = useChanges(`${score.homeGoals}:${score.guestGoals}`);
  const team = (id: number | null, name: string, value: number | null) => (
    <div className="flex items-center gap-2">
      <TeamLogo teamId={id} name={name} size={24} />
      <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
      <span key={goals} className={`tabular inline-block text-xl font-bold ${live ? 'text-(--color-live)' : 'text-(--color-ink-3)'} ${goals ? 'goal-flash' : ''}`}>
        {status !== 'scheduled' ? (value ?? '–') : '–'}
      </span>
    </div>
  );
  return (
    <Link to={`/spiel/${game.id}`} data-live={live} className="live-scorecard card block p-4 transition hover:border-(--color-brand)">
      <div className="mb-3 flex items-center justify-between gap-2 text-xs text-(--color-ink-3)">
        {live ? <LiveBadge small /> : status === 'finished' ? <span className="font-semibold">Endstand</span> : <span>Anwurf {formatTime(game.date)} Uhr</span>}
        <span className="min-w-0 flex-1 truncate font-medium">{league}</span>
        {live && 'phase' in score && <span className="shrink-0 font-semibold text-(--color-live)">{score.phase}</span>}
      </div>
      <div className="space-y-1.5">
        {team(game.homeId, game.home, score.homeGoals)}
        {team(game.guestId, game.guest, score.guestGoals)}
      </div>
    </Link>
  );
}

interface FeedItem {
  key: string;
  game: Game;
  event: MatchEvent;
  /** Roughly when it happened, to order events across games. */
  at: number;
}

function FeedRow({ game, event: e, fresh }: { game: Game; event: MatchEvent; fresh: boolean }) {
  const colors = useTeamColors(game.homeId, game.guestId);
  return (
    <li className={fresh ? 'ticker-in' : ''} style={colorStyle(colors)}>
      <Link to={`/spiel/${game.id}`} className="flex items-center gap-3 px-3 py-2 text-sm hover:bg-(--color-surface-2)">
        <span
          className="h-9 w-1 shrink-0 rounded-full"
          style={{ background: e.side === 'home' ? 'var(--color-home)' : e.side === 'guest' ? 'var(--color-guest)' : 'var(--color-line)' }}
        />
        <time className="tabular w-10 shrink-0 text-xs text-(--color-ink-3)" aria-label={`${e.clock} Spielzeit`}>{e.clock}</time>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">
            {e.type === 'disqualification' ? (e.disqualificationReport ? 'Blaue Karte' : 'Rote Karte') : e.type === 'sevenGoal' ? '7m-Tor' : 'Tor'} {e.player}
          </span>
          <span className="block truncate text-xs text-(--color-ink-3)">
            {game.home} – {game.guest}
          </span>
        </span>
        <span className="tabular shrink-0 rounded-md bg-(--color-surface-2) px-2 py-0.5 text-xs font-bold">
          {e.homeScore}:{e.guestScore}
        </span>
      </Link>
    </li>
  );
}

const FEED_TYPES: MatchEvent['type'][] = ['goal', 'sevenGoal', 'disqualification'];
const FEED_LENGTH = 60;

function Feed({ games, tickers }: { games: Game[]; tickers: Map<number, LiveGame> }) {
  const items: FeedItem[] = games
    .flatMap((game) =>
      (tickers.get(game.id)?.events ?? []).map((event, i) => ({
        key: `${game.id}-${i}`,
        game,
        event,
        at: game.ts + event.t * 1000 + (event.t > 1800 ? HALFTIME_MS : 0),
      })),
    )
    .filter((item) => FEED_TYPES.includes(item.event.type))
    .sort((a, b) => b.at - a.at)
    .slice(0, FEED_LENGTH);
  // Whatever was there when the page opened is old news; later entries drop in.
  const initial = useRef<Set<string> | null>(null);
  if (!initial.current && items.length) initial.current = new Set(items.map((i) => i.key));
  if (!items.length) return <Empty>Noch keine Tore – oder für die laufenden Spiele wird kein Ticker geführt.</Empty>;
  return (
    <ol className="card divide-y divide-(--color-line) overflow-hidden">
      {items.map(({ key, game, event }) => (
        <FeedRow key={key} game={game} event={event} fresh={!initial.current?.has(key)} />
      ))}
    </ol>
  );
}

/** All running games side by side, with the goals of all of them in one ticker. */
export function LivePage() {
  const { data: allGames, isPending, error } = useLiveSchedule(true);
  const { data: meta } = useMeta();
  const gender = useGender();
  const genderOf = genderLookup(meta?.leagues);
  // The league is stored by its short name: ids change every season.
  const [leagueShort, setLeagueState] = useState(() => storage.get('liveLeague') ?? 'all');
  const setLeagueShort = (short: string) => { storage.set('liveLeague', short === 'all' ? null : short); setLeagueState(short); };
  const leagueOptions = (meta?.leagues ?? []).filter((l) => gender === 'all' || leagueGender(l) === gender);
  const league = leagueOptions.find((l) => l.short === leagueShort) ?? null;
  const games = allGames.filter((g) => (league ? g.leagueId === league.id : gender === 'all' || genderOf(g.leagueId) === gender));
  const priority = { live: 0, scheduled: 1, finished: 2 };
  games.sort((a, b) => priority[a.status] - priority[b.status] || a.ts - b.ts);
  const sections = splitByGender(games, (g) => genderOf(g.leagueId), gender);
  const candidates = games.filter((g) => g.status === 'live');
  const tickers = useConference(candidates) ?? new Map<number, LiveGame>();
  const running = candidates.filter((g) => applyTickerResult(g, tickers.get(g.id)).status === 'live');
  const hiddenLive = allGames.filter((g) => g.status === 'live' && !games.includes(g)).length;
  const upcoming = games.filter((g) => g.status === 'scheduled');
  const counts = new Map<number, number>();
  for (const g of allGames) counts.set(g.leagueId, (counts.get(g.leagueId) ?? 0) + 1);
  const client = useQueryClient();
  const refreshing = useIsFetching({ queryKey: ['games', meta?.season, 'live'] }) > 0;
  const labels = new Map(leagueOptions.map((item) => [item.id, leagueLabel(item.short)]));
  const heading = <>
    <div className="page-heading">
      <div>
        <p className="page-eyebrow">Handball BW · Heute</p>
        <h1 className="page-title">Live-Konferenz</h1>
      </div>
      <button className="button-secondary" disabled={refreshing} aria-label="Spielstände aktualisieren"
        onClick={() => void refreshLive(client)}>
        <Icon name="refresh" size={18} className={refreshing ? 'motion-safe:animate-spin' : ''} />
        <span className="button-label">Aktualisieren</span>
      </button>
    </div>
    <label className="mb-5 block max-w-md text-xs font-semibold"><span className="sr-only">Liga</span>
      <select className="field" value={league?.short ?? 'all'} onChange={(e) => setLeagueShort(e.target.value)}>
        <option value="all">{gender === 'all' ? 'Alle Ligen' : `Alle ${GENDER_LABEL[gender]}-Ligen`}</option>
        {splitByGender(leagueOptions, leagueGender).map((section) => <optgroup key={section.gender ?? 'other'} label={section.gender ? GENDER_LABEL[section.gender] : 'Weitere'}>
          {section.items.map((l) => <option key={l.id} value={l.short}>{l.name}{counts.get(l.id) ? ` (${counts.get(l.id)})` : ''}</option>)}
        </optgroup>)}
      </select>
    </label>
    {hiddenLive > 0 && <div className="status-notice">
      {hiddenLive} {hiddenLive === 1 ? 'Live-Spiel ausgeblendet' : 'Live-Spiele ausgeblendet'} · {' '}
      <button className="text-action" onClick={() => { setLeagueShort('all'); setGender('all'); }}>Alle Filter zurücksetzen</button>
    </div>}
  </>;
  if (isPending) return <>{heading}<Loading /></>;
  if (error) return <>{heading}<ErrorBox error={error} /></>;
  if (!games.length) {
    return (
      <>{heading}<Empty>
        Gerade läuft kein Spiel{league ? ` in der ${league.name}` : gender !== 'all' ? ` der ${GENDER_LABEL[gender]}` : ''}. {league ? <TextLink to={`/liga/${league.id}`}>Zur Liga</TextLink> : <TextLink to="/">Zum Spielplan</TextLink>}
      </Empty></>
    );
  }
  return (
    <>{heading}<div className="grid gap-x-6 lg:grid-cols-2">
      <Section title={running.length ? `${running.length} ${running.length === 1 ? 'Spiel läuft' : 'Spiele laufen'}` : upcoming.length ? 'Gleich geht es los' : 'Gerade beendet'}>
        {sections.map((section) => (
          <div key={section.gender ?? 'other'}>
            {gender === 'all' && sections.length > 1 && <h3 className="gender-heading">{section.gender ? GENDER_LABEL[section.gender] : 'Weitere'}<span>{section.items.length}</span></h3>}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {section.items.map((g) => (
                <ScoreCard key={g.id} game={g} league={labels.get(g.leagueId) ?? ''} ticker={tickers.get(g.id)} />
              ))}
            </div>
          </div>
        ))}
      </Section>
      {running.length > 0 && (
        <Section title="Alle Tore">
          <Feed games={running} tickers={tickers} />
          <p className="mt-2 px-1 text-xs text-(--color-ink-3)">
            Die Reihenfolge der Tore aus verschiedenen Spielen ist geschätzt.
          </p>
        </Section>
      )}
    </div></>
  );
}
