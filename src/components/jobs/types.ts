// Client-side shapes mirroring the ApplyKit API responses. Kept loose (the
// JSON columns come back as `any`) but typed enough for the UI.
import type { Answers } from '@/lib/jobs/answers';
import type { AtsReport } from '@/lib/jobs/atsCheck';
import type { InterviewPrep } from '@/lib/jobs/prep';
import type { Point } from '@/lib/jobs/points';
import type { ChatTurn, Tailoring } from '@/lib/jobs/tailorChat';

export type { AtsReport, ChatTurn, InterviewPrep };

export type Resume = { id: string; label: string; r2Key: string; fileType: 'docx' | 'pdf'; createdAt: string };

// Analyses saved before adds and unverified were computed lack them.
export type Tweak = Pick<Point, 'original' | 'rewrite'> & Partial<Point>;

export type Score = { resumeId: string; label: string; score: number; rationale: string };

export type Analysis = {
  id: string;
  listingId: string;
  keywords: string[];
  requirements: string[];
  recommendedResumeId: string | null;
  scores: Score[];
  suggestedTweaks: Tweak[];
  gaps: string[] | null;
  atsNotes: string | null;
  coverage: Record<string, string[]> | null;
  createdAt: string;
};

export type AppEvent = {
  id: string;
  fromStatus: string | null;
  toStatus: string;
  note: string | null;
  createdAt: string;
};

export type Application = {
  id: string;
  status: string;
  field: string | null;
  resumeId: string | null;
  tailoredR2Key: string | null;
  coverLetterR2Key: string | null;
  atsR2Key: string | null;
  atsReport: AtsReport | null;
  tailoring: Tailoring | null;
  recruiterMessage: string | null;
  compOfferMin: number | null;
  compOfferMax: number | null;
  notes: string | null;
  appliedAt: string | null;
  events: AppEvent[];
};

export type Listing = {
  id: string;
  sourceUrl: string;
  applyUrl: string | null;
  ats: string | null;
  company: string;
  title: string;
  location: string | null;
  remote: boolean;
  description: string;
  compMin: number | null;
  compMax: number | null;
  field: string | null;
  createdAt: string;
  analysis: Analysis | null;
  application: Application | null;
  match: Match | null;
  prep: InterviewPrep | null;
  answers: Answers | null;
};

export type Match = {
  resumeId: string;
  label: string;
  skillScore: number;
  matched: string[];
  aiScore: number | null;
  reason: string;
  missing: string;
  source: 'skills' | 'ai' | 'analysis';
};
