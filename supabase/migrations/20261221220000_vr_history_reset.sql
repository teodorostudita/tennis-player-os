-- Tennis Player OS v1.3.22
-- VR Lab (modulo 13): azzeramento dello storico dei punteggi.
-- Le serie non vengono cancellate: ricevono archived_at e l'app legge solo
-- quelle con archived_at nullo, così i record ripartono da zero con le
-- prossime serie. Per ripristinarle basta rimettere archived_at a null.
-- Non distruttiva.

alter table public.vr_training_sessions
  add column if not exists archived_at timestamptz;

comment on column public.vr_training_sessions.archived_at is
  'Set when the series belongs to an archived history cycle; the app shows only rows where it is null.';

create index if not exists vr_training_sessions_active_idx
  on public.vr_training_sessions (athlete_id, drill_key, completed_at desc)
  where archived_at is null;

update public.vr_training_sessions
set archived_at = now()
where archived_at is null;
