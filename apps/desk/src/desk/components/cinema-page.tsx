import type { Model } from '../model';
import type { DeskState } from '../state';
import type { Press } from '../view/needs-buttons';
import { reelOf } from '../view/reel';

import { PANE_LIST, PANE_ROW } from './detail-pane';
import { SuggestionReel } from './suggestion-reel';

type Props = {
  m: Model;
  state: DeskState;
  now: Date;
  /** Puts a card on the stage, and its id in the hash */
  onSelect: (ticket: string) => void;
  onPress: (press: Press) => void;
};

/** The Cinema page: the day's suggestions as a reel, a card on the stage to say Yes or No to */
export const CinemaPage = ({ m, state, now, onSelect, onPress }: Props) => (
  <div className={PANE_ROW}>
    <div className={PANE_LIST}>
      <SuggestionReel
        reel={
          // The cards are waited for, so the stage does not jump when they land; a failed read shows text cards
          state.data.ideas === null ||
          (state.data.suggestionCards === null &&
            !state.errors.has('suggestionCards'))
            ? null
            : reelOf(m, state, now)
        }
        ticket={state.ui.cinemaTicket}
        now={now}
        canCommand={m.controls !== null}
        onSelect={onSelect}
        onPress={onPress}
      />
    </div>
  </div>
);
