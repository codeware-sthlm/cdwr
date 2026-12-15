import { CdwrCloud } from '@codeware/shared/ui/primitives';

/** The platform's mark and name, shown above every auth card */
export function AuthBrand() {
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="text-foreground opacity-80">
        <CdwrCloud size={72} />
      </div>
      <span className="text-lg font-medium tracking-widest text-muted-foreground">
        Codeware CMS
      </span>
    </div>
  );
}
