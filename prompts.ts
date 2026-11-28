/**
 * MCP prompts: guided research workflows that combine the Open Archieven tools.
 *
 * Prompt arguments are strings (MCP prompt arguments are always strings);
 * archive_code completes to the 3-letter archive codes of get_archives.
 * The texts are English instructions to the model, which answers in the
 * user's language.
 */
import { completable, type McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

type Icons = Array<{ src: string; mimeType?: string; sizes?: string[] }>;
type CompleteArchive = (value: string) => Promise<string[]>;

const ANSWER_RULES =
  'Report only what the records say: never invent persons, dates or relations, and say so when nothing ' +
  'was found or a link between records is uncertain. Cite every record with its URL ' +
  '(https://www.openarchieven.nl/{archive}:{identifier}). Answer in the language of the user.';

function text(t: string) {
  return { messages: [{ role: 'user' as const, content: { type: 'text' as const, text: t } }] };
}

function opt(label: string, value: string | undefined): string {
  return value && value.trim() ? `\n- ${label}: ${value.trim()}` : '';
}

export const PROMPT_NAMES = ['research_ancestor', 'search_transcriptions_topic', 'surname_analysis'] as const;

export function registerPrompts(server: McpServer, completeArchive: CompleteArchive, icons: Icons): void {
  const archiveArg = completable(z.string(), (value: string) => completeArchive(value ?? ''))
    .optional()
    .describe('3-letter archive code to restrict the search to (see get_archives)');

  server.registerPrompt(
    'research_ancestor',
    {
      title: 'Research an ancestor',
      description:
        'Find a person in the historical records and reconstruct their life events (birth, marriage, death) ' +
        'and close relatives, with sources.',
      argsSchema: z.object({
        name: z.string().describe('Name of the person, e.g. "Jan Jansen" or "Jansen"'),
        place: z.string().optional().describe('Place of an event, e.g. "Gouda"'),
        period: z.string().optional().describe('Year or period, e.g. "1850" or "1820-1880"'),
        archive_code: archiveArg,
      }),
      icons,
    },
    ({ name, place, period, archive_code }) =>
      text(
        `Research this person in the Open Archieven records:\n- name: ${name}` +
          opt('place', place) +
          opt('period', period) +
          opt('archive_code', archive_code) +
          '\n\nSteps:\n' +
          '1. search_records with the name (and eventplace / archive_code when given; use the period to pick ' +
          'hits). Run variants for spelling (patronymics, "ij"/"y", with and without tussenvoegsel) if needed.\n' +
          '2. For the most likely hits, show_record (archive + identifier) to read all persons in the record: ' +
          'parents, partner, witnesses.\n' +
          '3. Fill the gaps with get_births, get_marriages and get_deaths (name, eventplace, eventyear), and ' +
          'match_record (name + birth year) to find other records of the same person.\n' +
          '4. Summarise as a short timeline (date, event, place, record URL) and list the relatives found.\n\n' +
          ANSWER_RULES,
      ),
  );

  server.registerPrompt(
    'search_transcriptions_topic',
    {
      title: 'Search transcribed documents',
      description:
        'Search the full-text transcriptions of handwritten documents for a topic, name or place, and show ' +
        'the best pages.',
      argsSchema: z.object({
        topic: z.string().describe('Search terms: a name, place, subject or phrase'),
        archive_code: archiveArg,
        period: z.string().optional().describe('Year or period, e.g. "1700-1750"'),
      }),
      icons,
    },
    ({ topic, archive_code, period }) =>
      text(
        `Search the transcribed documents for:\n- topic: ${topic}` +
          opt('archive_code', archive_code) +
          opt('period', period) +
          '\n\nSteps:\n' +
          '1. search_transcriptions with q (and archive_code; year_start / year_end from the period). Try ' +
          'historic spellings when there are few hits.\n' +
          '2. For the most relevant hits, show_transcription to read the page; quote the passage that matters.\n' +
          '3. Offer view_transcription (ids of the best pages, highlight_term = the topic) to open the scans.\n' +
          '4. Summarise per page: document, date, what it says about the topic, and the source URL.\n\n' +
          'Transcriptions are machine-made (HTR) and may contain reading errors: say so when a reading is unsure. ' +
          ANSWER_RULES,
      ),
  );

  server.registerPrompt(
    'surname_analysis',
    {
      title: 'Analyse a surname',
      description:
        'Describe where and when a family name occurs in the records: regions, periods, professions and ' +
        'source types.',
      argsSchema: z.object({
        surname: z.string().describe('Family name, e.g. "Coret"'),
        place: z.string().optional().describe('Place to focus on, e.g. "Leiden"'),
      }),
      icons,
    },
    ({ surname, place }) =>
      text(
        `Analyse the family name "${surname}" in the Open Archieven records` +
          (place && place.trim() ? `, with a focus on ${place.trim()}` : '') +
          '.\n\nSteps:\n' +
          '1. search_records with the surname to see the number of records and typical hits.\n' +
          '2. get_breakdown (group_by place, then year, then sourcetype) for the distribution; ' +
          'get_family_name_stats (eventplace) to compare with other names in that place.\n' +
          '3. get_profession_stats for the place to put occupations in context.\n' +
          '4. Summarise: where the name concentrates, from when, in which kinds of sources, with a few ' +
          'example records.\n\n' +
          'Statistics count records, not unique persons. ' +
          ANSWER_RULES,
      ),
  );
}
