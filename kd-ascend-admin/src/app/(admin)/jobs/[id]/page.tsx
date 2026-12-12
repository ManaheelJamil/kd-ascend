'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, Calendar, CircleCheck, Clock, DollarSign, MapPin, SquarePen } from 'lucide-react';
import { JobApplicationsTable } from '@/components/JobApplicationsTable';
import { JobStatusPicker } from '@/components/JobBits';
import { JobStatusConfirmDialog } from '@/components/JobDialogs';
import { useToast } from '@/components/Toast';
import { Button, Card, FullPageSpinner, PageShell, cn, ui } from '@/components/ui';
import { subscribeJobApplications } from '@/lib/jobApplications';
import { longDayFromIso, shortDayFromIso } from '@/lib/format';
import {
  jobClosePayoutToast,
  subscribeJob,
  jobStatusLabel,
  updateJobStatus,
  type Job,
  type JobStatus,
} from '@/lib/jobs';

/** Fact tile (Figma 500:3904): icon + label on one line, value below. */
function JobFact({ icon: Icon, label, value }: { icon: React.ElementType; label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-[17.5px] bg-page px-[22px] py-[20px]">
      <p className="flex items-center gap-3 text-[15px] font-medium text-muted">
        <Icon className="size-[22px] shrink-0 text-brand" strokeWidth={1.8} />
        {label}
      </p>
      <p className="mt-3 text-[16px] leading-snug font-bold text-ink sm:text-[17px]">{value}</p>
    </div>
  );
}

/** Orange pill (gender / slots left). */
function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex h-[42px] items-center gap-2 rounded-full bg-brand/[0.08] px-[18px] text-[15px] font-medium text-navy">
      {children}
    </span>
  );
}

export default function JobDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const toast = useToast();
  const [job, setJob] = useState<Job | null | undefined>(undefined);
  const [statusBusy, setStatusBusy] = useState(false);
  const [statusConfirm, setStatusConfirm] = useState<JobStatus | null>(null);
  const [approvedCount, setApprovedCount] = useState(0);

  // Job and its application counts, live from Firestore.
  useEffect(() => {
    if (!id) {
      setJob(null);
      return;
    }
    const offJob = subscribeJob(id, setJob, () => setJob(null));
    const offApps = subscribeJobApplications(id, (list) => setApprovedCount(list.filter((a) => a.status === 'approved').length));
    return () => {
      offJob();
      offApps();
    };
  }, [id]);

  // Links to "?tab=applications" (older links, notifications) jump to the applications table.
  const loaded = !!job;
  useEffect(() => {
    if (!loaded || new URLSearchParams(window.location.search).get('tab') !== 'applications') return;
    const t = window.setTimeout(() => document.getElementById('applications')?.scrollIntoView({ behavior: 'smooth' }), 300);
    return () => window.clearTimeout(t);
  }, [loaded]);

  const requestStatusChange = (next: JobStatus) => {
    if (!job || next === job.status) return;
    setStatusConfirm(next);
  };

  const applyStatusChange = async () => {
    if (!job || !statusConfirm || statusConfirm === job.status) return;
    setStatusBusy(true);
    try {
      const { createdPayouts } = await updateJobStatus(job.id, statusConfirm);
      setJob({ ...job, status: statusConfirm });
      const base = `Job status updated to ${jobStatusLabel(statusConfirm)}.`;
      toast.success(
        statusConfirm === 'closed' ? jobClosePayoutToast(base, createdPayouts) : base,
      );
      setStatusConfirm(null);
    } catch (e) {
      toast.error((e as Error).message || 'Could not update job status.');
    } finally {
      setStatusBusy(false);
    }
  };

  if (job === undefined) return <FullPageSpinner />;
  if (!job) {
    return (
      <PageShell>
        <h1 className={ui.pageHeading}>Job not found</h1>
        <Link href="/jobs" className="mt-4 text-brand underline">
          Back to jobs
        </Link>
      </PageShell>
    );
  }

  const pageTitle = `${job.corporateName} – ${job.title}`;
  const posted = longDayFromIso(job.postedOn ?? job.eventDate);
  const male = Number.parseInt(job.slotsMale, 10) || 0;
  const female = Number.parseInt(job.slotsFemale, 10) || 0;
  const slotsLeft = Math.max(0, male + female - approvedCount);

  // One page (Figma 500:3904): job card, then the applications table below it.
  return (
    <PageShell variant="detail">
      <div className="flex items-start gap-[18px]">
        <button
          type="button"
          onClick={() => (window.history.length > 1 ? router.back() : router.push('/jobs'))}
          aria-label="Back"
          className="mt-1 grid size-11 shrink-0 place-items-center rounded-full bg-white sm:size-[54px] text-ink transition hover:bg-line"
        >
          <ArrowLeft className="size-[22px]" />
        </button>
        <div className="min-w-0">
          <h1 className={cn(ui.pageHeading, 'max-w-3xl')}>{pageTitle}</h1>
          <p className={ui.pageSubheading}>
            Posted on {posted} · {job.jobId}
          </p>
        </div>
      </div>

      <Card pad="lg">
        <JobStatusPicker value={job.status} onChange={requestStatusChange} busy={statusBusy} />

        <div className="mt-8 grid max-w-[660px] gap-[18px] sm:grid-cols-3">
          <JobFact icon={Calendar} label="Event Date" value={shortDayFromIso(job.eventDate)} />
          <JobFact icon={Clock} label="Event Time" value={job.eventTime || '—'} />
          <JobFact icon={DollarSign} label="Rate" value={job.salary || '—'} />
        </div>

        <div className="mt-8 flex flex-wrap gap-3">
          {male > 0 ? <Chip>Male · {male}</Chip> : null}
          {female > 0 ? <Chip>Female · {female}</Chip> : null}
          <Chip>
            <span className="grid size-[23px] place-items-center rounded-full border border-brand text-[12.5px] font-semibold text-brand">
              {slotsLeft}
            </span>
            Slots Left
          </Chip>
        </div>

        <h2 className={cn('mt-9', ui.sectionTitle)}>About the Job</h2>
        <p className="mt-4 max-w-3xl whitespace-pre-line text-[15.8px] leading-relaxed text-muted">{job.description || '—'}</p>

        {job.requirements.length > 0 ? (
          <>
            <h2 className={cn('mt-9', ui.sectionTitle)}>Requirements</h2>
            <ul className="mt-4 flex flex-col gap-3">
              {job.requirements.map((req) => (
                <li key={req} className="flex items-start gap-3 text-[15px] text-ink">
                  <CircleCheck className="mt-0.5 size-[18px] shrink-0 text-brand" strokeWidth={2} />
                  {req}
                </li>
              ))}
            </ul>
          </>
        ) : null}

        <h2 className={cn('mt-9', ui.sectionTitle)}>Event Location</h2>
        <p className="mt-4 inline-flex max-w-full items-center gap-3 rounded-control bg-page px-[18px] py-[14px] text-[15.5px] font-semibold text-ink">
          <MapPin className="size-5 shrink-0 text-brand" />
          {job.location || '—'}
        </p>

        <div className="mt-8">
          <Link href={`/jobs/${job.id}/edit`}>
            <Button className="h-[48px] px-6">
              <SquarePen className="size-[18px]" />
              Edit post
            </Button>
          </Link>
        </div>
      </Card>

      <div id="applications" className="scroll-mt-6">
        <JobApplicationsTable jobId={job.id} job={job} />
      </div>

      <JobStatusConfirmDialog
        job={job}
        nextStatus={statusConfirm}
        open={!!statusConfirm}
        onClose={() => setStatusConfirm(null)}
        onConfirm={applyStatusChange}
      />
    </PageShell>
  );
}
