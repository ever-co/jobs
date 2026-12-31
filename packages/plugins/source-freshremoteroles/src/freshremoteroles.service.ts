import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { createHttpClient, postedFromTimestamp, postedTimeFields } from '@ever-jobs/common';
import {
  classifyScrapeError,
  getJobTypeFromString,
  IScraper,
  JobPostDto,
  JobResponseDto,
  LocationDto,
  ScrapeDiagnostics,
  ScraperInputDto,
  Site,
} from '@ever-jobs/models';
import { SourcePlugin } from '@ever-jobs/plugin';

const ENDPOINT = 'https://freshremoteroles.com/api/v1/jobs';
const INTERVAL_MS = 2100; // Public REST limit is 30 requests/minute.
const MAX_PAGES = 5;
const pageSchema = z.object({
  snapshot: z.string().min(1),
  page: z.number().int(),
  jobs: z.array(z.unknown()),
  next: z.string().nullable(),
});
const cardSchema = z.object({
  id: z.string().min(1),
  title: z.string().trim().min(1),
  company: z.string().trim().min(1),
  url: z.url().startsWith('https://freshremoteroles.com/jobs/'),
  location: z.string().nullish(),
  published_at: z.string(),
  technologies: z.array(z.object({ label: z.string() })).nullish(),
  employment_type: z.object({ label: z.string() }).nullish(),
});

function match(card: z.infer<typeof cardSchema>, input: ScraperInputDto, now: number): JobPostDto | null {
  const skills = card.technologies?.map((t) => t.label) ?? [];
  const text = [card.title, card.company, ...skills].join(' ').toLowerCase();
  if (
    input.searchTerm
      ?.toLowerCase()
      .split(/\s+/)
      .some((word) => !text.includes(word))
  )
    return null;
  const where = input.location?.trim();
  if (where && !/^[a-z]{2}$/i.test(where) && !card.location?.toLowerCase().includes(where.toLowerCase()))
    return null;
  const employmentType = card.employment_type?.label;
  const kind = employmentType ? getJobTypeFromString(employmentType) : null;
  if (input.jobType && input.jobType !== kind) return null;
  const posted = postedFromTimestamp(card.published_at, now);
  if (
    input.hoursOld != null &&
    (!posted.datePostedAt || Date.parse(posted.datePostedAt) < now - input.hoursOld * 3600000)
  )
    return null;
  return new JobPostDto({
    id: 'freshremoteroles-' + card.id,
    site: Site.FRESHREMOTEROLES,
    title: card.title,
    companyName: card.company,
    jobUrl: card.url,
    isRemote: true,
    location: card.location ? new LocationDto({ text: card.location }) : null,
    employmentType,
    jobType: kind ? [kind] : null,
    skills,
    ...postedTimeFields(posted),
  });
}

@SourcePlugin({
  site: Site.FRESHREMOTEROLES,
  name: 'FreshRemoteRoles',
  category: 'remote',
  description: 'Remote listings from the public snapshot',
  clientMinIntervalFloorMs: INTERVAL_MS,
  crawl: { minIntervalMs: INTERVAL_MS, maxConcurrentPerHost: 1 },
})
@Injectable()
export class FreshRemoteRolesService implements IScraper {
  async scrape(input: ScraperInputDto): Promise<JobResponseDto> {
    const wanted = Math.trunc(input.resultsWanted ?? 15);
    let skip = Math.max(0, Math.trunc(input.offset ?? 0));
    if (input.easyApply || !Number.isFinite(wanted) || wanted <= 0 || !Number.isFinite(skip))
      return new JobResponseDto();
    const client = createHttpClient({
      proxies: input.proxies,
      caCert: input.caCert,
      timeout: input.requestTimeout,
      minIntervalFloorMs: INTERVAL_MS,
    });
    const jobs: JobPostDto[] = [];
    const seen = new Set<string>();
    const now = Date.now();
    let snapshot: string | undefined;
    const country = input.location?.trim();
    let url = new URL(ENDPOINT);
    if (country && /^[a-z]{2}$/i.test(country)) url.searchParams.set('country', country.toUpperCase());
    try {
      for (let number = 1; number <= MAX_PAGES; number++) {
        const response = await client.get<unknown>(url.href);
        const page = pageSchema.parse(response.data);
        snapshot ??= page.snapshot;
        if (page.snapshot !== snapshot || page.page !== number)
          throw new Error('Unexpected FreshRemoteRoles snapshot');
        for (const raw of page.jobs) {
          const parsed = cardSchema.safeParse(raw);
          if (!parsed.success || seen.has(parsed.data.id)) continue;
          seen.add(parsed.data.id);
          const job = match(parsed.data, input, now);
          if (!job) continue;
          if (skip > 0) {
            skip--;
            continue;
          }
          jobs.push(job);
          if (jobs.length === wanted) return new JobResponseDto(jobs);
        }
        if (!page.next) return new JobResponseDto(jobs);
        url = new URL(page.next, ENDPOINT);
        if (
          url.origin + url.pathname !== ENDPOINT ||
          url.username ||
          url.password ||
          url.searchParams.get('snapshot') !== snapshot ||
          url.searchParams.get('page') !== String(number + 1)
        ) {
          throw new Error('Unexpected FreshRemoteRoles next link');
        }
      }
      return new JobResponseDto(
        jobs,
        new ScrapeDiagnostics('partial', 'FreshRemoteRoles search reached five pages'),
      );
    } catch (error) {
      const failure =
        error instanceof z.ZodError
          ? new ScrapeDiagnostics('fetch_error', 'Invalid FreshRemoteRoles page')
          : classifyScrapeError(error);
      return new JobResponseDto(jobs, jobs.length ? new ScrapeDiagnostics('partial', failure.detail) : failure);
    }
  }
}
