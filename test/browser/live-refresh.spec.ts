import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { berlinDay, weekStart } from '../../shared/dates.ts';

const api = path.resolve('web/public/api');
const read = (file: string) => JSON.parse(fs.readFileSync(path.join(api, `${file}.json`), 'utf8'));
const season = read('index').currentSeason;
const meta = read(`s/${season}/meta`);
const template = read(`s/${season}/games`).find((g: any) => g.homeId && g.guestId);

async function mockWeek(page: import('@playwright/test').Page, games: typeof template[]) {
  const weeks = [...new Set(games.map((game) => weekStart(berlinDay(game.ts))))];
  await page.route('**/api/s/*/meta.json', (route) => route.fulfill({ json: { ...meta, weeks } }));
  await page.route('**/api/s/*/week/*.json', (route) => {
    const week = new URL(route.request().url()).pathname.split('/').at(-1)?.replace('.json', '');
    return route.fulfill({ json: games.filter((game) => weekStart(berlinDay(game.ts)) === week) });
  });
}

test('conference shows a received goal while another ticker is still loading', async ({ page }) => {
  const now = Date.now();
  const games = [0, 1].map((i) => ({ ...template, id: template.id + i, ts: now - 30 * 60_000, status: 'live', liveFlag: true,
    homeGoals: 0, guestGoals: 0, homePoints: null, guestPoints: null, tickerToken: `refresh-${i}` }));
  let release!: () => void;
  const slow = new Promise<void>((resolve) => { release = resolve; });
  let waiting = false;
  await mockWeek(page, games);
  await page.route('https://spo.handball4all.de/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('cmd') === 'getAllTickerMessages') {
      if (url.searchParams.get('token') === 'refresh-1') { waiting = true; await slow; }
      return route.fulfill({ json: [{ game_time: '300', home_score: '1', guest_score: '0', message: 'Tor für die Heimmannschaft durch die Nummer 7' }] });
    }
    if (url.searchParams.get('cmd') === 'getAllGameInfo') return route.fulfill({ json: {} });
    return route.fulfill({ json: [{ content: { score: [], actualGames: [], futureGames: { games: games.map((g) => ({ gID: String(g.id), live: true,
      gToken: g.tickerToken, gHomeGoals: '0', gGuestGoals: '0', gHomePoints: '', gGuestPoints: '' })) } } }] });
  });
  try {
    await page.goto('live');
    await expect.poll(() => waiting).toBe(true);
    const card = page.locator(`.live-scorecard[href$="/spiel/${games[0].id}"]`);
    await expect(card).toContainText('5. Minute', { timeout: 2000 });
    await expect(page.locator('main ol')).toContainText('1:0');
  } finally { release(); }
});

test('received league scores survive a return to the live overview during a slow refresh', async ({ page }) => {
  const now = Date.now();
  const games = [0, 1].map((i) => ({ ...template, id: template.id + i, leagueId: template.leagueId + i,
    ts: now - 30 * 60_000, status: 'scheduled', liveFlag: false, homeGoals: null, guestGoals: null, homePoints: null, guestPoints: null, tickerToken: null }));
  let release!: () => void;
  const slow = new Promise<void>((resolve) => { release = resolve; });
  let waiting = false;
  await mockWeek(page, games);
  await page.route(`**/api/s/*/game/${games[0].id}.json`, (route) => route.fulfill({ json: {
    game: games[0], league: { id: template.leagueId, name: 'Testliga', short: 'M-VL-1-BW' }, report: null, summary: null, previous: [], reportUrl: null,
  } }));
  await page.route('https://spo.handball4all.de/**', async (route) => {
    const url = new URL(route.request().url());
    const second = Number(url.searchParams.get('cl')) === games[1].leagueId;
    if (second) { waiting = true; await slow; }
    const g = games[second ? 1 : 0];
    return route.fulfill({ json: [{ content: { score: [], actualGames: [], futureGames: { games: [{ gID: String(g.id),
      live: true, gToken: '', gHomeGoals: '12', gGuestGoals: '10', gHomePoints: '', gGuestPoints: '' }] } } }] });
  });
  try {
    await page.goto('live');
    await expect.poll(() => waiting).toBe(true);
    const card = page.locator(`.live-scorecard[href$="/spiel/${games[0].id}"]`);
    await expect(card).toContainText('LIVE', { timeout: 2000 });
    await card.click();
    await expect(page.locator('.match-scoreboard')).toContainText('12:10', { timeout: 2000 });
    await page.locator('nav:visible a[href$="/live"]').click();
    await expect(card).toContainText('LIVE', { timeout: 2000 });
    await expect(card).not.toContainText('gleich');
  } finally { release(); }
});

test('restoring the app from Safari immediately refreshes the score', async ({ page }) => {
  const game = { ...template, ts: Date.now() - 30 * 60_000, status: 'scheduled', liveFlag: false,
    homeGoals: null, guestGoals: null, homePoints: null, guestPoints: null, tickerToken: null };
  await mockWeek(page, [game]);
  let goals = '12';
  await page.route('https://spo.handball4all.de/**', route => route.fulfill({ json: [{ content: {
    score: [], actualGames: [], futureGames: { games: [{ gID: String(game.id), live: true,
      gToken: '', gHomeGoals: goals, gGuestGoals: '10', gHomePoints: '', gGuestPoints: '' }] },
  } }] }));
  await page.goto('live');
  const card = page.locator('.live-scorecard').first();
  await expect(card).toContainText('12');
  goals = '13';
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  // League requests are spaced by 1.5 s. A normal polling cycle takes at least 12 s.
  await expect(card).toContainText('13', { timeout: 4000 });
  goals = '14';
  await page.getByRole('button', { name: 'Spielstände aktualisieren' }).click();
  await expect(card).toContainText('14', { timeout: 4000 });
});

test('ticker goals appear before the live flag, league score and roster', async ({ page }) => {
  const game = { ...template, ts: Date.now() - 10 * 60_000, status: 'scheduled', liveFlag: false,
    homeGoals: null, guestGoals: null, homePoints: null, guestPoints: null, tickerToken: null };
  await mockWeek(page, [game]);
  let release!: () => void;
  const slow = new Promise<void>(resolve => { release = resolve; });
  await page.route('https://spo.handball4all.de/**', async route => {
    const cmd = new URL(route.request().url()).searchParams.get('cmd');
    if (cmd === 'getAllGameInfo') {
      await slow;
      return route.fulfill({ json: {} });
    }
    if (cmd === 'getAllTickerMessages') return route.fulfill({ json: [
      { game_time: '300', home_score: '1', guest_score: '0', message: 'Tor für die Heimmannschaft durch die Nummer 7' },
    ] });
    return route.fulfill({ json: [{ content: { score: [], actualGames: [], futureGames: { games: [{
      gID: String(game.id), gToken: 'early', live: false, gHomeGoals: '', gGuestGoals: '', gHomePoints: '', gGuestPoints: '',
    }] } } }] });
  });
  try {
    await page.goto('live');
    await expect(page.locator('main ol')).toContainText('1:0', { timeout: 3500 });
    await expect(page.locator('.live-scorecard')).toContainText('5. Minute');
  } finally { release(); }
});

test('live matches fit the home screen and hidden games can be restored', async ({ page }) => {
  const games = [0, 1, 2].map(i => ({ ...template, id: template.id + i, ts: Date.now() - 15 * 60_000,
    status: 'live', liveFlag: true, homeGoals: 9, guestGoals: 12, homePoints: null, guestPoints: null, tickerToken: null }));
  await mockWeek(page, games);
  await page.route('https://spo.handball4all.de/**', route => route.fulfill({ json: [] }));
  await page.goto('./');
  await expect(page.locator('.live-rail a')).toHaveCount(3);
  await expect(page.locator('.league-group')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.locator('.live-banner').click();
  await expect(page.locator('.live-scorecard')).toHaveCount(3);
  const other = meta.leagues.find((l: { id: number }) => l.id !== template.leagueId);
  await page.locator('main select').selectOption(other.short);
  await expect(page.locator('main')).toContainText('3 Live-Spiele ausgeblendet');
  await page.getByRole('button', { name: 'Alle Filter zurücksetzen' }).click();
  await expect(page.locator('.live-scorecard')).toHaveCount(3);
});
