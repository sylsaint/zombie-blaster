import { DATA_FILES, parseChapter, parseGameData, type GameData } from '../core/data';

export type Fetcher = (url: string) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;

/**
 * Fetches and validates every table under public/data/: the shared tables first, then each level
 * file the chapter lists. Any missing file or malformed field rejects with a descriptive error.
 */
export async function fetchGameData(baseUrl: string, fetcher: Fetcher = (url) => fetch(url)): Promise<GameData> {
  const get = async (file: string): Promise<unknown> => {
    const res = await fetcher(`${baseUrl}data/${file}`);
    if (!res.ok) {
      throw new Error(`data/${file}: HTTP ${res.status}`);
    }
    return (await res.json()) as unknown;
  };
  const [combat, enemies, affixes, skills, chapter] = await Promise.all([
    get(DATA_FILES.combat),
    get(DATA_FILES.enemies),
    get(DATA_FILES.affixes),
    get(DATA_FILES.skills),
    get(DATA_FILES.chapter),
  ]);
  const files = parseChapter(chapter).levels.flatMap((l) => (l.file ? [l.file] : []));
  const levels = Object.fromEntries(await Promise.all(files.map(async (f) => [f, await get(f)] as const)));
  return parseGameData({ combat, enemies, affixes, skills, chapter, levels });
}
