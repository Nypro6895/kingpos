export type SetupStepProps = {
  salonId: string;
  formId: string;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onSaved: (salonId?: string) => Promise<void>;
  onError: (message: string) => void;
};

export type InfoStepProps = SetupStepProps & {
  accountId?: string;
  onName: (name: string) => void;
  onClaimChange?: (claim: boolean) => void;
  onActionLabel?: (label: string) => void;
};

export type HoursStepProps = SetupStepProps & {
  part: "opening" | "shifts" | "booking";
};
