# Color picker

Color inputs for React: `ColorPicker`, a popover that lets the user search and pick a Tailwind color, and `ColorField`, the oklch color field that theme-studio uses.

## Use it

Pass the selected color as `value` and listen for changes with `onChange`. Both take a `ColorPickerColor`, or `null` for no color. This is how the cms admin's color field uses it, in `libs/app-cms/ui/fields/src/lib/color-picker/ColorPickerField.client.tsx`:

```tsx
import { ColorPicker, type ColorPickerColor } from '@codeware/shared/ui/color-picker';

const { value, setValue } = useField<ColorPickerColor | null>({ path });

<ColorPicker value={value} onChange={(color) => setValue(color)} />;
```

The other props are `labels`, for the popover texts, and `trigger`, for the trigger button or a custom `element`. The stories in `color-picker.stories.tsx` cover a picker with a pre-selected color, a small trigger button (`buttonSize`, `labelSelect`) and custom `labels`. None of them uses `trigger.element`.
