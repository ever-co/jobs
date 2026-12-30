import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { createHttpClient, postedFromTimestamp, postedTimeFields } from '@ever-jobs/common';
import {
  classifyScrapeError,
  CompensationDto,
  Country,
  getCompensationInterval,
  getJobTypeFromString,
  IScraper,
  JobPostDto,
  JobResponseDto,
  JobType,
  LocationDto,
  ScrapeDiagnostics,
  ScraperInputDto,
  Site,
} from '@ever-jobs/models';
import { SourcePlugin } from '@ever-jobs/plugin';

const URL = 'https://api.thejobsapi.com/v1/demo/jobs';
const PAGE_SIZE = 100;
const MAX_PAGES = 5; // The free daily feed contains at most 500 US postings.
const pageSchema = z.object({ jobs: z.array(z.unknown()), next_cursor: z.string().nullable() });
const listing = z.object({
  id: z.number().int().positive(),
  title: z.string().trim().min(1),
  organization: z.string().trim().min(1),
  country: z.literal('US'),
  status: z.literal('active'),
  url: z.url({ protocol: /^https?$/ }),
  apply_url: z.url({ protocol: /^https?$/ }).nullish(),
  locations: z
    .array(
      z.object({
        label: z.string(),
        city: z.string().nullish(),
        state: z.string().nullish(),
        postal_code: z.string().nullish(),
      }),
    )
    .nullish(),
  remote: z.boolean().nullish(),
  description_text: z.string().nullish(),
  posted_at: z.string().nullish(),
  employment_types: z.array(z.string()).nullish(),
  salary: z
    .object({
      source: z.string(),
      period: z.string().nullish(),
      currency: z.string().nullish(),
      min: z.number().nullish(),
      max: z.number().nullish(),
    })
    .nullish(),
});

function mapJob(raw: z.infer<typeof listing>, input: ScraperInputDto, now: number): JobPostDto | null {
  const text = (raw.title + ' ' + raw.organization).toLowerCase();
  if (
    input.searchTerm
      ?.toLowerCase()
      .split(/\s+/)
      .some((word) => !text.includes(word))
  )
    return null;
  if (input.isRemote && !raw.remote) return null;
  const posted = raw.posted_at ? postedFromTimestamp(raw.posted_at, now) : undefined;
  if (
    input.hoursOld != null &&
    (!posted?.datePostedAt || Date.parse(posted.datePostedAt) < now - input.hoursOld * 3600000)
  )
    return null;
  const types = (raw.employment_types ?? [])
    .map((code) => (code === 'CONTRACTOR' ? JobType.CONTRACT : getJobTypeFromString(code.replaceAll('_', ' '))))
    .filter((kind): kind is JobType => !!kind);
  if (input.jobType && !types.includes(input.jobType)) return null;
  const locations = (raw.locations ?? []).map(
    (p) =>
      new LocationDto({
        country: Country.USA,
        city: p.city,
        state: p.state,
        text: p.label,
        postalCode: p.postal_code,
      }),
  );
  const where = input.location?.trim().toLowerCase();
  const filtered = where && !['us', 'usa', 'united states'].includes(where);
  const location = filtered
    ? locations.find((p) =>
        where.length === 2
          ? p.state?.toLowerCase() === where
          : p.text?.toLowerCase().includes(where) || p.city?.toLowerCase() === where,
      )
    : locations[0];
  if (filtered && !location) return null;

  const pay = raw.salary;
  const interval = pay?.period && getCompensationInterval(pay.period);
  const compensation =
    pay?.source === 'employer' && interval && pay.currency && (pay.min != null || pay.max != null)
      ? new CompensationDto({ minAmount: pay.min, maxAmount: pay.max, interval, currency: pay.currency })
      : null;
  return new JobPostDto({
    id: 'thejobsapi-' + raw.id,
    site: Site.THEJOBSAPI,
    title: raw.title,
    companyName: raw.organization,
    jobUrl: raw.url,
    jobUrlDirect: raw.apply_url,
    description: raw.description_text,
    location: location ?? new LocationDto({ country: Country.USA }),
    locations,
    countryCode: 'US',
    isRemote: raw.remote,
    jobType: types.length ? types : null,
    compensation,
    ...(compensation ? { salarySource: 'direct_data' } : {}),
    ...(posted ? postedTimeFields(posted) : {}),
  });
}

@SourcePlugin({
  site: Site.THEJOBSAPI,
  name: 'The Jobs API',
  category: 'job-board',
  description: 'Daily US employer feed',
})
@Injectable()
export class TheJobsApiService implements IScraper {
  async scrape(input: ScraperInputDto): Promise<JobResponseDto> {
    const wanted = Math.trunc(input.resultsWanted ?? 15);
    let skip = Math.max(0, Math.trunc(input.offset ?? 0));
    if (
      input.easyApply ||
      !Number.isFinite(wanted) ||
      wanted <= 0 ||
      !Number.isFinite(skip) ||
      skip >= PAGE_SIZE * MAX_PAGES
    )
      return new JobResponseDto();
    const client = createHttpClient({
      proxies: input.proxies,
      caCert: input.caCert,
      timeout: input.requestTimeout,
    });
    const jobs: JobPostDto[] = [];
    const seen = new Set<number>();
    const cursors = new Set<string>();
    const now = Date.now();
    let cursor: string | undefined;
    try {
      for (let i = 0; i < MAX_PAGES; i++) {
        const response = await client.get<unknown>(URL, { params: { limit: PAGE_SIZE, cursor } });
        const page = pageSchema.parse(response.data);
        for (const row of page.jobs) {
          const parsed = listing.safeParse(row);
          if (!parsed.success || seen.has(parsed.data.id)) continue;
          seen.add(parsed.data.id);
          const job = mapJob(parsed.data, input, now);
          if (!job) continue;
          if (skip > 0) {
            skip--;
            continue;
          }
          jobs.push(job);
          if (jobs.length === wanted) return new JobResponseDto(jobs);
        }
        if (!page.next_cursor) return new JobResponseDto(jobs);
        cursor = page.next_cursor;
        if (cursors.has(cursor)) throw new Error('Repeated feed cursor');
        cursors.add(cursor);
      }
      return new JobResponseDto(jobs, new ScrapeDiagnostics('partial', 'Daily feed page limit reached'));
    } catch (error) {
      const failure =
        error instanceof z.ZodError
          ? new ScrapeDiagnostics('fetch_error', 'Invalid daily feed response')
          : classifyScrapeError(error);
      return new JobResponseDto(jobs, jobs.length ? new ScrapeDiagnostics('partial', failure.detail) : failure);
    }
  }
}
