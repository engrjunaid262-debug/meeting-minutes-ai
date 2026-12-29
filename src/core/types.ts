export type Role = 'owner' | 'editor' | 'viewer'
export type MeetingStatus = 'draft' | 'recording' | 'recorded' | 'processing' | 'review' | 'completed'
export type ActionStatus = 'New' | 'Pending' | 'In Progress' | 'Completed' | 'Overdue' | 'On Hold'
export type DateNature = 'confirmed' | 'suggested' | 'proposed' | 'follow-up' | 'background'
export const NS = 'Not Specified'

export interface Participant { id: string; name: string; company: string; designation: string; department: string; kind: 'Internal' | 'External' }
export interface AgendaItem { id: string; title: string }
export interface MeetingInfo {
  company: string; title: string; subject: string; objective: string; date: string; startTime: string; endTime: string
  location: string; type: string; organizer: string; chairperson: string; lang1: string; lang2: string; glossary: string; expectedSpeakers: number
}
export interface Meeting {
  id: string; ownerId: string; createdAt: number; updatedAt: number; status: MeetingStatus; tz: string
  info: MeetingInfo; participants: Participant[]; agenda: AgendaItem[]
  speakers: Record<string, string>                       // speaker number -> participant id
  audio: { samples: number; chunks: number; gaps: { at: number; ms: number; why: string }[] }
  processed: { sec: number; done: boolean; engine?: string }
  approvedAt?: number
  wantedReview?: number
}
export interface Segment {
  id: string; start: number; end: number; spk: number; text: string; original?: string; lang: string
  conf: number; uncertain: boolean; reasons: string[]; edited?: boolean; reviewed?: boolean; pendingMt?: boolean; rough?: string
}
export interface Due {
  date: string | null; time: string | null; raw: string; needsConfirm: boolean; reason: string; alternatives?: string[]
  nature: DateNature; confirmed: boolean
}
export interface Comment { at: number; by: string; text: string }
export interface ActionItem {
  id: string; meetingId: string; kind: 'action' | 'follow-up'; text: string; owner: string; company: string; department: string
  agendaId: string; segId: string; at: number; quote: string; due: Due | null; followUp: string | null
  status: ActionStatus; confidence: number; comments: Comment[]; offsets: string[]; custom: string[]; remindAt: string; snoozedUntil?: number
  assignedTo?: string; manual?: boolean; fired?: string[]; completedAt?: number; tz: string
}
export interface DocSection { id: string; h: string; level: 1 | 2; kind: 'text' | 'actions' | 'meta'; body: string }
export interface Doc { title: string; sections: DocSection[]; generatedAt: number; editedAt?: number; writer: string }

export const uid = () => crypto.randomUUID()
