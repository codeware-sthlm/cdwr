// Copy of tools/cdwr/src/commands/agent/supabase.types.ts: keep the two in step until they are generated.
/**
 * Hand-written to match agent-queue/supabase/migrations until the migration is applied;
 * then replace it with the output of `supabase gen types typescript`.
 */
export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  public: {
    Tables: {
      runs: {
        Row: {
          id: number;
          started_at: string;
          finished_at: string | null;
          outcome: string;
          ticket: string | null;
          detail: string | null;
          host: string;
          attended: boolean | null;
          job: Json;
        };
        Insert: {
          id?: never;
          started_at: string;
          finished_at?: string | null;
          outcome: string;
          ticket?: string | null;
          detail?: string | null;
          host: string;
          attended?: boolean | null;
          job?: Json;
        };
        Update: {
          id?: never;
          started_at?: string;
          finished_at?: string | null;
          outcome?: string;
          ticket?: string | null;
          detail?: string | null;
          host?: string;
          attended?: boolean | null;
          job?: Json;
        };
        Relationships: [];
      };
      usage: {
        Row: {
          id: number;
          day: string;
          ticket: string | null;
          model: string;
          role: 'planning' | 'orchestrating' | 'implementing' | 'chat';
          input_tokens: number;
          output_tokens: number;
          cache_read_tokens: number;
          cache_write_tokens: number;
          cost_usd: number;
          host: string;
        };
        Insert: {
          id?: never;
          day: string;
          ticket?: string | null;
          model: string;
          role: 'planning' | 'orchestrating' | 'implementing' | 'chat';
          input_tokens?: number;
          output_tokens?: number;
          cache_read_tokens?: number;
          cache_write_tokens?: number;
          cost_usd?: number;
          host: string;
        };
        Update: {
          id?: never;
          day?: string;
          ticket?: string | null;
          model?: string;
          role?: 'planning' | 'orchestrating' | 'implementing' | 'chat';
          input_tokens?: number;
          output_tokens?: number;
          cache_read_tokens?: number;
          cache_write_tokens?: number;
          cost_usd?: number;
          host?: string;
        };
        Relationships: [];
      };
      usage_hours: {
        Row: {
          hour: string;
          host: string;
          model: string;
          role: string;
          input_tokens: number;
          output_tokens: number;
          cache_read_tokens: number;
          cache_write_tokens: number;
          cost_usd: number;
          updated_at: string;
        };
        Insert: {
          hour: string;
          host: string;
          model: string;
          role: string;
          input_tokens?: number;
          output_tokens?: number;
          cache_read_tokens?: number;
          cache_write_tokens?: number;
          cost_usd?: number;
          updated_at?: string;
        };
        Update: {
          hour?: string;
          host?: string;
          model?: string;
          role?: string;
          input_tokens?: number;
          output_tokens?: number;
          cache_read_tokens?: number;
          cache_write_tokens?: number;
          cost_usd?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      activity: {
        Row: {
          id: number;
          event_id: string;
          at: string;
          ticket: string | null;
          actor: 'agent' | 'scheduler' | 'human';
          change: string;
          host: string | null;
        };
        Insert: {
          id?: never;
          event_id: string;
          at: string;
          ticket?: string | null;
          actor: 'agent' | 'scheduler' | 'human';
          change: string;
          host?: string | null;
        };
        Update: {
          id?: never;
          event_id?: string;
          at?: string;
          ticket?: string | null;
          actor?: 'agent' | 'scheduler' | 'human';
          change?: string;
          host?: string | null;
        };
        Relationships: [];
      };
      queue_state: {
        Row: {
          host: string;
          at: string;
          last_run: string | null;
          attended: string | null;
          suggested: string | null;
          devlog: string | null;
          devlog_next: Json | null;
          suggest_next: Json | null;
          job: string | null;
          view: Json | null;
          watch: Json | null;
          review: string | null;
          deploy: Json | null;
          notify: Json | null;
        };
        Insert: {
          host: string;
          at: string;
          last_run?: string | null;
          attended?: string | null;
          suggested?: string | null;
          devlog?: string | null;
          devlog_next?: Json | null;
          suggest_next?: Json | null;
          job?: string | null;
          view?: Json | null;
          watch?: Json | null;
          review?: string | null;
          deploy?: Json | null;
          notify?: Json | null;
        };
        Update: {
          host?: string;
          at?: string;
          last_run?: string | null;
          attended?: string | null;
          suggested?: string | null;
          devlog?: string | null;
          devlog_next?: Json | null;
          suggest_next?: Json | null;
          job?: string | null;
          view?: Json | null;
          watch?: Json | null;
          review?: string | null;
          deploy?: Json | null;
          notify?: Json | null;
        };
        Relationships: [];
      };
      issue_events: {
        Row: {
          issue_id: string;
          identifier: string | null;
          action: string;
          updated_at: string;
        };
        Insert: {
          issue_id: string;
          identifier?: string | null;
          action: string;
          updated_at: string;
        };
        Update: {
          issue_id?: string;
          identifier?: string | null;
          action?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      github_events: {
        Row: {
          subject: string;
          pr: number | null;
          action: string;
          updated_at: string;
        };
        Insert: {
          subject: string;
          pr?: number | null;
          action: string;
          updated_at: string;
        };
        Update: {
          subject?: string;
          pr?: number | null;
          action?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      host_metrics: {
        Row: {
          id: number;
          host: string;
          at: string;
          cores: number;
          load1: number;
          load5: number;
          load15: number;
          mem_total: number;
          mem_available: number;
          swap_total: number;
          swap_free: number;
          disk_total: number;
          disk_free: number;
          cgroup_mem_current: number | null;
          cgroup_mem_max: number | null;
          exposed: string[] | null;
          boot_at: string | null;
          boot_reason: string | null;
        };
        Insert: {
          id?: never;
          host: string;
          at?: string;
          cores: number;
          load1: number;
          load5: number;
          load15: number;
          mem_total: number;
          mem_available: number;
          swap_total: number;
          swap_free: number;
          disk_total: number;
          disk_free: number;
          cgroup_mem_current?: number | null;
          cgroup_mem_max?: number | null;
          exposed?: string[] | null;
          boot_at?: string | null;
          boot_reason?: string | null;
        };
        Update: {
          id?: never;
          host?: string;
          at?: string;
          cores?: number;
          load1?: number;
          load5?: number;
          load15?: number;
          mem_total?: number;
          mem_available?: number;
          swap_total?: number;
          swap_free?: number;
          disk_total?: number;
          disk_free?: number;
          cgroup_mem_current?: number | null;
          cgroup_mem_max?: number | null;
          exposed?: string[] | null;
          boot_at?: string | null;
          boot_reason?: string | null;
        };
        Relationships: [];
      };
      tenant_state: {
        Row: {
          key: string;
          at: string;
          name: string | null;
          deployment: string | null;
          status: string | null;
          apps: Json;
          domains: Json;
          switches: Json;
          db: Json;
          sentry: Json;
          visitors: Json;
          deploy: Json;
          backup: Json;
          drift: Json;
          changed_at: Json;
          showcase: Json;
          mail: Json;
          errors: Json;
        };
        Insert: {
          key: string;
          at: string;
          name?: string | null;
          deployment?: string | null;
          status?: string | null;
          apps?: Json;
          domains?: Json;
          switches?: Json;
          db?: Json;
          sentry?: Json;
          visitors?: Json;
          deploy?: Json;
          backup?: Json;
          drift?: Json;
          changed_at?: Json;
          showcase?: Json;
          mail?: Json;
          errors?: Json;
        };
        Update: {
          key?: string;
          at?: string;
          name?: string | null;
          deployment?: string | null;
          status?: string | null;
          apps?: Json;
          domains?: Json;
          switches?: Json;
          db?: Json;
          sentry?: Json;
          visitors?: Json;
          deploy?: Json;
          backup?: Json;
          drift?: Json;
          changed_at?: Json;
          showcase?: Json;
          mail?: Json;
          errors?: Json;
        };
        Relationships: [];
      };
      builds: {
        Row: {
          workflow: string;
          sha: string;
          run_created_at: string;
          updated_at: string;
        };
        Insert: {
          workflow: string;
          sha: string;
          run_created_at: string;
          updated_at: string;
        };
        Update: {
          workflow?: string;
          sha?: string;
          run_created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      deploy_app_results: {
        Row: {
          run_id: number;
          run_attempt: number;
          name: string;
          app: string | null;
          tenant: string | null;
          project: string;
          outcome: string;
          failure_class: string | null;
          error_line: string | null;
          still_serving: boolean | null;
          checked_at: string;
          created_at: string;
        };
        Insert: {
          run_id: number;
          run_attempt?: number;
          name: string;
          app?: string | null;
          tenant?: string | null;
          project: string;
          outcome: string;
          failure_class?: string | null;
          error_line?: string | null;
          still_serving?: boolean | null;
          checked_at: string;
          created_at?: string;
        };
        Update: {
          run_id?: number;
          run_attempt?: number;
          name?: string;
          app?: string | null;
          tenant?: string | null;
          project?: string;
          outcome?: string;
          failure_class?: string | null;
          error_line?: string | null;
          still_serving?: boolean | null;
          checked_at?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      deploy_runs: {
        Row: {
          run_id: number;
          run_attempt: number;
          status: string;
          conclusion: string | null;
          sha: string | null;
          branch: string | null;
          event: string | null;
          started_at: string | null;
          updated_at: string;
        };
        Insert: {
          run_id: number;
          run_attempt?: number;
          status: string;
          conclusion?: string | null;
          sha?: string | null;
          branch?: string | null;
          event?: string | null;
          started_at?: string | null;
          updated_at: string;
        };
        Update: {
          run_id?: number;
          run_attempt?: number;
          status?: string;
          conclusion?: string | null;
          sha?: string | null;
          branch?: string | null;
          event?: string | null;
          started_at?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      plan_usage: {
        Row: {
          kind: string;
          resets_at: string;
          used_percentage: number;
          sampled_at: string;
          host: string;
        };
        Insert: {
          kind: string;
          resets_at: string;
          used_percentage: number;
          sampled_at?: string;
          host: string;
        };
        Update: {
          kind?: string;
          resets_at?: string;
          used_percentage?: number;
          sampled_at?: string;
          host?: string;
        };
        Relationships: [];
      };
      sessions: {
        Row: {
          id: string;
          host: string;
          kind: string;
          last_seen: string;
          state: string | null;
          detail: string | null;
          ticket: string | null;
          started_at: string | null;
        };
        Insert: {
          id: string;
          host: string;
          kind: string;
          last_seen: string;
          state?: string | null;
          detail?: string | null;
          ticket?: string | null;
          started_at?: string | null;
        };
        Update: {
          id?: string;
          host?: string;
          kind?: string;
          last_seen?: string;
          state?: string | null;
          detail?: string | null;
          ticket?: string | null;
          started_at?: string | null;
        };
        Relationships: [];
      };
      desk_commands: {
        Row: {
          id: number;
          at: string;
          host: string;
          kind: string;
          args: Json;
          actor: string;
          status: string;
          applied_at: string | null;
          note: string | null;
        };
        Insert: {
          id?: never;
          at?: string;
          host: string;
          kind: string;
          args?: Json;
          actor: string;
          status?: string;
          applied_at?: string | null;
          note?: string | null;
        };
        Update: {
          id?: never;
          at?: string;
          host?: string;
          kind?: string;
          args?: Json;
          actor?: string;
          status?: string;
          applied_at?: string | null;
          note?: string | null;
        };
        Relationships: [];
      };
      guard_holds: {
        Row: {
          glob: string;
          reason: string;
          actor: string;
          at: string;
        };
        Insert: {
          glob: string;
          reason: string;
          actor: string;
          at?: string;
        };
        Update: {
          glob?: string;
          reason?: string;
          actor?: string;
          at?: string;
        };
        Relationships: [];
      };
      guard_areas: {
        Row: {
          area: string;
          level: string;
          actor: string;
          at: string;
        };
        Insert: {
          area: string;
          level: string;
          actor: string;
          at?: string;
        };
        Update: {
          area?: string;
          level?: string;
          actor?: string;
          at?: string;
        };
        Relationships: [];
      };
      area_events: {
        Row: {
          event_id: string;
          at: string;
          host: string;
          kind: string;
          areas: string[];
          ticket: string | null;
          pr: number | null;
          detail: Json;
          received_at: string;
        };
        Insert: {
          event_id: string;
          at: string;
          host: string;
          kind: string;
          areas: string[];
          ticket?: string | null;
          pr?: number | null;
          detail?: Json;
          received_at?: string;
        };
        Update: {
          event_id?: string;
          at?: string;
          host?: string;
          kind?: string;
          areas?: string[];
          ticket?: string | null;
          pr?: number | null;
          detail?: Json;
          received_at?: string;
        };
        Relationships: [];
      };
      guard_suggestions: {
        Row: {
          id: number;
          at: string;
          area: string;
          level: string;
          evidence: Json;
          declined_at: string | null;
          actor: string | null;
          accepted_at: string | null;
        };
        Insert: {
          id?: never;
          at?: string;
          area: string;
          level: string;
          evidence: Json;
          declined_at?: string | null;
          actor?: string | null;
          accepted_at?: string | null;
        };
        Update: {
          id?: never;
          at?: string;
          area?: string;
          level?: string;
          evidence?: Json;
          declined_at?: string | null;
          actor?: string | null;
          accepted_at?: string | null;
        };
        Relationships: [];
      };
      notices: {
        Row: {
          id: string;
          at: string;
          host: string;
          level: string;
          source: string | null;
          ticket: string | null;
          text: string;
          state: string;
          forwarded_at: string | null;
          received_at: string;
        };
        Insert: {
          id: string;
          at: string;
          host: string;
          level: string;
          source?: string | null;
          ticket?: string | null;
          text: string;
          state?: string;
          forwarded_at?: string | null;
          received_at?: string;
        };
        Update: {
          id?: string;
          at?: string;
          host?: string;
          level?: string;
          source?: string | null;
          ticket?: string | null;
          text?: string;
          state?: string;
          forwarded_at?: string | null;
          received_at?: string;
        };
        Relationships: [];
      };
      snoozes: {
        Row: {
          ticket: string;
          kind: string;
          event_at: string | null;
          at: string;
          actor: string;
        };
        Insert: {
          ticket: string;
          kind: string;
          event_at?: string | null;
          at?: string;
          actor: string;
        };
        Update: {
          ticket?: string;
          kind?: string;
          event_at?: string | null;
          at?: string;
          actor?: string;
        };
        Relationships: [];
      };
      deck_later: {
        Row: {
          ticket: string;
          until: string | null;
          seen_updated_at: string;
          at: string;
          actor: string;
        };
        Insert: {
          ticket: string;
          until?: string | null;
          seen_updated_at: string;
          at?: string;
          actor: string;
        };
        Update: {
          ticket?: string;
          until?: string | null;
          seen_updated_at?: string;
          at?: string;
          actor?: string;
        };
        Relationships: [];
      };
      dismiss_pile: {
        Row: {
          ticket: string;
          reason: string;
          at: string;
          actor: string;
        };
        Insert: {
          ticket: string;
          reason: string;
          at?: string;
          actor: string;
        };
        Update: {
          ticket?: string;
          reason?: string;
          at?: string;
          actor?: string;
        };
        Relationships: [];
      };
      reviews: {
        Row: {
          id: number;
          host: string;
          at: string;
          brief: string;
          actions: Json;
          findings: Json;
          stale: Json;
          suggestions: Json;
          own: Json | null;
          cost: number | null;
          model: string | null;
        };
        Insert: {
          id?: never;
          host: string;
          at?: string;
          brief: string;
          actions?: Json;
          findings?: Json;
          stale?: Json;
          suggestions?: Json;
          own?: Json | null;
          cost?: number | null;
          model?: string | null;
        };
        Update: {
          id?: never;
          host?: string;
          at?: string;
          brief?: string;
          actions?: Json;
          findings?: Json;
          stale?: Json;
          suggestions?: Json;
          own?: Json | null;
          cost?: number | null;
          model?: string | null;
        };
        Relationships: [];
      };
      own_actions: {
        Row: {
          event_id: string;
          at: string;
          host: string;
          kind: string;
          ticket: string | null;
          pr: number | null;
          title: string | null;
          target: string | null;
          result: string;
          reason: string | null;
          received_at: string;
        };
        Insert: {
          event_id: string;
          at: string;
          host: string;
          kind: string;
          ticket?: string | null;
          pr?: number | null;
          title?: string | null;
          target?: string | null;
          result: string;
          reason?: string | null;
          received_at?: string;
        };
        Update: {
          event_id?: string;
          at?: string;
          host?: string;
          kind?: string;
          ticket?: string | null;
          pr?: number | null;
          title?: string | null;
          target?: string | null;
          result?: string;
          reason?: string | null;
          received_at?: string;
        };
        Relationships: [];
      };
      review_dismissals: {
        Row: {
          finding_id: string;
          at: string;
          actor: string | null;
          note: string | null;
        };
        Insert: {
          finding_id: string;
          at?: string;
          actor?: string | null;
          note?: string | null;
        };
        Update: {
          finding_id?: string;
          at?: string;
          actor?: string | null;
          note?: string | null;
        };
        Relationships: [];
      };
      suggestion_cards: {
        Row: {
          ticket: string;
          reel_on: string;
          kind: string;
          area: string | null;
          lane: string | null;
          wild: boolean;
          title: string;
          why: string;
          before_path: string | null;
          after_path: string | null;
          diff: string | null;
          created_at: string;
        };
        Insert: {
          ticket: string;
          reel_on: string;
          kind: string;
          area?: string | null;
          lane?: string | null;
          wild?: boolean;
          title: string;
          why: string;
          before_path?: string | null;
          after_path?: string | null;
          diff?: string | null;
          created_at?: string;
        };
        Update: {
          ticket?: string;
          reel_on?: string;
          kind?: string;
          area?: string | null;
          lane?: string | null;
          wild?: boolean;
          title?: string;
          why?: string;
          before_path?: string | null;
          after_path?: string | null;
          diff?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      gap_dismissals: {
        Row: {
          gap_id: string;
          at: string;
          actor: string | null;
          note: string | null;
        };
        Insert: {
          gap_id: string;
          at?: string;
          actor?: string | null;
          note?: string | null;
        };
        Update: {
          gap_id?: string;
          at?: string;
          actor?: string | null;
          note?: string | null;
        };
        Relationships: [];
      };
      refinements: {
        Row: {
          id: number;
          host: string;
          at: string;
          proposals: Json;
          read: Json;
          tickets: number;
          cost: number | null;
          model: string | null;
        };
        Insert: {
          id?: never;
          host: string;
          at?: string;
          proposals?: Json;
          read?: Json;
          tickets: number;
          cost?: number | null;
          model?: string | null;
        };
        Update: {
          id?: never;
          host?: string;
          at?: string;
          proposals?: Json;
          read?: Json;
          tickets?: number;
          cost?: number | null;
          model?: string | null;
        };
        Relationships: [];
      };
      ticket_index: {
        Row: {
          ticket: string;
          title: string;
          score: number;
          previous_score: number | null;
          parts: Json;
          judged: boolean;
          refined_at: string | null;
          updated_at: string;
          refinement: number | null;
        };
        Insert: {
          ticket: string;
          title: string;
          score: number;
          previous_score?: number | null;
          parts: Json;
          judged?: boolean;
          refined_at?: string | null;
          updated_at?: string;
          refinement?: number | null;
        };
        Update: {
          ticket?: string;
          title?: string;
          score?: number;
          previous_score?: number | null;
          parts?: Json;
          judged?: boolean;
          refined_at?: string | null;
          updated_at?: string;
          refinement?: number | null;
        };
        Relationships: [];
      };
      refinement_accepts: {
        Row: {
          finding_id: string;
          at: string;
          actor: string;
          action: string | null;
          target: string | null;
          state: string | null;
          note: string | null;
          draft: Json | null;
          drafted_at: string | null;
          correction: string | null;
          claimed_at: string | null;
        };
        Insert: {
          finding_id: string;
          at?: string;
          actor: string;
          action?: string | null;
          target?: string | null;
          state?: string | null;
          note?: string | null;
          draft?: Json | null;
          drafted_at?: string | null;
          correction?: string | null;
          claimed_at?: string | null;
        };
        Update: {
          finding_id?: string;
          at?: string;
          actor?: string;
          action?: string | null;
          target?: string | null;
          state?: string | null;
          note?: string | null;
          draft?: Json | null;
          drafted_at?: string | null;
          correction?: string | null;
          claimed_at?: string | null;
        };
        Relationships: [];
      };
      desk_marks: {
        Row: {
          key: string;
          at: string;
        };
        Insert: {
          key: string;
          at: string;
        };
        Update: {
          key?: string;
          at?: string;
        };
        Relationships: [];
      };
      chat_threads: {
        Row: {
          id: string;
          title: string;
          status: string;
          labels: string[];
          created_at: string;
          updated_at: string;
          reopened_at: string | null;
        };
        Insert: {
          id?: string;
          title: string;
          status?: string;
          labels?: string[];
          created_at?: string;
          updated_at?: string;
          reopened_at?: string | null;
        };
        Update: {
          id?: string;
          title?: string;
          status?: string;
          labels?: string[];
          created_at?: string;
          updated_at?: string;
          reopened_at?: string | null;
        };
        Relationships: [];
      };
    };
    Views: {
      status: {
        Row: {
          last_run: Json | null;
          hosts: Json | null;
        };
        Relationships: [];
      };
      guard_record: {
        Row: {
          area: string;
          merged: number;
          self_merged: number;
          reverts: number;
          health_failed: number;
          sentry: number;
          drops: number;
          copilot: number;
          reopened: number;
          cancelled: number;
        };
        Relationships: [];
      };
      flow_segments: {
        Row: {
          ticket: string;
          phase:
            | 'queued'
            | 'working'
            | 'planned'
            | 'needs-input'
            | 'review'
            | 'merging'
            | 'done'
            | 'closed'
            | 'left';
          started_at: string;
          ended_at: string | null;
          actor: 'agent' | 'human';
        };
        Relationships: [];
      };
      flow_waits: {
        Row: {
          ticket: string;
          started_at: string;
          ended_at: string | null;
          comment: string | null;
          reason:
            | 'plan'
            | 'attended'
            | 'rerun'
            | 'identity'
            | 'conflict'
            | 'question'
            | 'other';
        };
        Relationships: [];
      };
    };
    Functions: {
      desk_abandon: {
        Args: {
          p_host: string;
          p_actor: string;
          p_at: string;
          p_session: string | null;
        };
        Returns: { id: number; status: string; note: string | null }[];
      };
      desk_snooze: {
        Args: {
          p_host: string;
          p_actor: string;
          p_at: string;
          p_ticket: string;
          p_kind: string;
          p_event_at: string | null;
        };
        Returns: { id: number; status: string; note: string | null }[];
      };
      desk_wake: {
        Args: {
          p_host: string;
          p_actor: string;
          p_at: string;
          p_ticket: string;
        };
        Returns: { id: number; status: string; note: string | null }[];
      };
      desk_dismiss: {
        Args: {
          p_host: string;
          p_actor: string;
          p_at: string;
          p_finding: string;
          p_note: string | null;
        };
        Returns: { id: number; status: string; note: string | null }[];
      };
      desk_gap_dismiss: {
        Args: {
          p_host: string;
          p_actor: string;
          p_at: string;
          p_gap: string;
          p_note: string | null;
        };
        Returns: { id: number; status: string; note: string | null }[];
      };
      desk_gap_restore: {
        Args: {
          p_host: string;
          p_actor: string;
          p_at: string;
          p_gap: string;
        };
        Returns: { id: number; status: string; note: string | null }[];
      };
      desk_seen: {
        Args: {
          p_host: string;
          p_actor: string;
          p_at: string;
          p_key: string;
          p_mark: string;
        };
        Returns: { id: number; status: string; note: string | null }[];
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};
