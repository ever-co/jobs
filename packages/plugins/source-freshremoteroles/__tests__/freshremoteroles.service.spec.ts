import { createHttpClient } from '@ever-jobs/common';
import { ScraperInputDto } from '@ever-jobs/models';
import { FreshRemoteRolesService } from '@ever-jobs/source-freshremoteroles';

jest.mock('@ever-jobs/common', () => ({
  ...jest.requireActual('@ever-jobs/common'),
  createHttpClient: jest.fn(),
}));

const card = (id: string) => ({
  id,
  title: 'Engineer',
  company: 'Example',
  location: 'Worldwide',
  url: 'https://freshremoteroles.com/jobs/' + id + '?utm_source=api',
  published_at: '2026-01-01T00:00:00Z',
  technologies: [{ label: 'Python' }],
});
const next = '/api/v1/jobs?page=2&snapshot=abc';
const page = (number: number, jobs: unknown[], link: string | null = null) => ({
  data: { snapshot: 'abc', page: number, jobs, next: link },
});

describe('FreshRemoteRolesService', () => {
  const get = jest.fn();
  const service = new FreshRemoteRolesService();
  beforeEach(() => {
    get.mockReset();
    jest.mocked(createHttpClient).mockReturnValue({ get } as unknown as ReturnType<typeof createHttpClient>);
  });

  it('counts unique matching cards across snapshot pages before applying the offset', async () => {
    get
      .mockResolvedValueOnce(page(1, [{}, { ...card('0'), title: 'Design' }, card('1')], next))
      .mockResolvedValueOnce(page(2, [card('1'), card('2'), card('3')]));
    const result = await service.scrape(
      new ScraperInputDto({
        searchTerm: 'engineer PYTHON',
        location: 'de',
        resultsWanted: 1,
        offset: 1,
      }),
    );
    expect(createHttpClient).toHaveBeenCalledWith(expect.objectContaining({ minIntervalFloorMs: 2100 }));
    expect(get.mock.calls).toEqual([
      ['https://freshremoteroles.com/api/v1/jobs?country=DE'],
      ['https://freshremoteroles.com' + next],
    ]);
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs[0]).toMatchObject({
      jobUrl: card('2').url,
      id: 'freshremoteroles-2',
      location: { text: 'Worldwide' },
      isRemote: true,
    });
    expect(result.jobs[0].jobUrlDirect).toBeFalsy();
  });

  it.each(['https://example.org' + next, next + 'changed', '/api/v1/jobs?page=1&snapshot=abc'])(
    'does not follow an invalid link %s',
    async (link) => {
      get.mockResolvedValueOnce(page(1, [card('1')], link));
      const result = await service.scrape(new ScraperInputDto());
      expect(result.jobs).toHaveLength(1);
      expect(result.diagnostics?.reason).toBe('partial');
      expect(get).toHaveBeenCalledTimes(1);
    },
  );

  it('reports incomplete searches at the page limit', async () => {
    for (let i = 1; i <= 5; i++)
      get.mockResolvedValueOnce(page(i, [card(String(i))], '/api/v1/jobs?page=' + (i + 1) + '&snapshot=abc'));
    const result = await service.scrape(new ScraperInputDto({ searchTerm: 'designer' }));
    expect(result.jobs).toHaveLength(0);
    expect(result.diagnostics?.reason).toBe('partial');
    expect(get).toHaveBeenCalledTimes(5);
  });
});
