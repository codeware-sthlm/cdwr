// The args rules of the desk-command function for the commands a chat may propose: the function's
// own file, so a card can be pressed only when the function would take it
// eslint-disable-next-line @nx/enforce-module-boundaries -- a plain file the Edge Function bundles, no project
export {
  PROPOSAL_KINDS,
  checkProposal,
  type ProposalArgs,
  type ProposalCheck,
  type ProposalKind
} from '../../../../tools/cdwr/agent-queue/supabase/functions/_shared/command-args';
