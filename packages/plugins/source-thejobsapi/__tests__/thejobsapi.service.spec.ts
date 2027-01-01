import { createHttpClient } from '@ever-jobs/common';
import { CompensationInterval, JobType, ScraperInputDto } from '@ever-jobs/models';
import { TheJobsApiService } from '@ever-jobs/source-thejobsapi';

jest.mock('@ever-jobs/common', () => ({
  ...jest.requireActual('@ever-jobs/common'),
  createHttpClient: jest.fn(),
}));
const listing = (id: number) => ({
  id,
  title: 'Support engineer',
  organization: 'Example',
  country: 'US',
  status: 'active',
  url: 'https://example.org/jobs/' + id,
  locations: [
    { label: 'Seattle, WA', city: 'Seattle', state: 'WA' },
    { label: 'Denver, CO', city: 'Denver', state: 'CO' },
  ],
  employment_types: ['FULL_TIME'],
  remote: true,
  posted_at: '2026-01-01T08:00:00Z',
  salary: { min: 22, max: 26, period: 'HOUR', currency: 'USD', source: 'employer' },
});
const page = (jobs: unknown[], next_cursor: string | null = null) => ({ data: { jobs, next_cursor } });

describe('TheJobsApiService', () => {
  const get = jest.fn();
  const service = new TheJobsApiService();
  beforeEach(() => {
    get.mockReset();
    jest.mocked(createHttpClient).mockReturnValue({ get } as unknown as ReturnType<typeof createHttpClient>);
  });
  it('filters locally before counting unique matches and keeps secondary locations', async () => {
    get
      .mockResolvedValueOnce(page([{}, { ...listing(1), remote: false }, listing(2)], 'next'))
      .mockResolvedValueOnce(page([listing(2), listing(3)], 'more'));
    const result = await service.scrape(
      new ScraperInputDto({
        searchTerm: 'Example ENGINEER',
        location: 'Denver',
        isRemote: true,
        jobType: JobType.FULL_TIME,
        offset: 1,
        resultsWanted: 1,
      }),
    );
    expect(get).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenLastCalledWith('https://api.thejobsapi.com/v1/demo/jobs', {
      params: { limit: 100, cursor: 'next' },
    });
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs[0]).toMatchObject({
      id: 'thejobsapi-3',
      location: { city: 'Denver' },
      jobUrl: listing(3).url,
      compensation: { minAmount: 22, maxAmount: 26, interval: CompensationInterval.HOURLY, currency: 'USD' },
    });
    expect(result.jobs[0].locations).toHaveLength(2);
  });
  it('keeps unknown dates and excludes estimates', async () => {
    const job = { ...listing(1), posted_at: null, salary: { ...listing(1).salary, source: 'estimate' } };
    get.mockResolvedValue(page([job]));
    const result = await service.scrape(new ScraperInputDto());
    expect(result.jobs[0].compensation).toBeNull();
    expect(result.jobs[0].datePostedAt).toBeFalsy();
    expect((await service.scrape(new ScraperInputDto({ hoursOld: 24 }))).jobs).toHaveLength(0);
  });
  it('retains results if the next page repeats its cursor', async () => {
    get.mockResolvedValue(page([listing(1)], 'same'));
    const result = await service.scrape(new ScraperInputDto());
    expect(result.jobs).toHaveLength(1);
    expect(result.diagnostics?.reason).toBe('partial');
    expect(get).toHaveBeenCalledTimes(2);
  });
  it('stops on an invalid response envelope', async () => {
    get.mockResolvedValue({ data: {} });
    const result = await service.scrape(new ScraperInputDto());
    expect(result.diagnostics?.reason).toBe('fetch_error');
    expect(get).toHaveBeenCalledTimes(1);
  });
});
