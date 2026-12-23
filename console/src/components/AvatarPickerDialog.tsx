import { useState } from "react";
import { Radio } from "@base-ui/react/radio";
import { Button } from "@/components/ui/button";
import { RadioGroup } from "@/components/ui/radio-group";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { AdminApiClient } from "../lib/api-client";
import { presetAvatarLabel } from "../lib/activity-details";
import { describeFailure, type Failure } from "../lib/admin-errors";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import {
  AVATAR_CATEGORIES,
  AVATAR_IDS,
  Avatar,
  avatarCategoryOf,
  categoryAvatarIds,
  type AvatarCategory,
} from "./Avatar";
import { BusyButton } from "./BusyButton";
import { ConsoleDialog } from "./ConsoleDialog";

export interface AvatarPickerDialogProps {
  api: AdminApiClient;
  loginId: string;
  current: string;
  lang?: ConsoleLanguage;
  /** The server confirmed the new avatar. */
  onSaved: (avatar: string) => void;
  onClose: () => void;
}

/**
 * Lets the account holder choose `initial` or a preset from four categories (`인물`, `동물`,
 * `조형`, `레트로`). Every tab shows `initial` first followed by that category's 23 presets in an
 * 8-column grid (24 choices).
 */
export function AvatarPickerDialog({
  api,
  loginId,
  current,
  lang = "ko",
  onSaved,
  onClose,
}: AvatarPickerDialogProps) {
  const t = getMessages(lang);
  const a = t.account;
  const [chosen, setChosen] = useState(AVATAR_IDS.includes(current) ? current : "initial");
  const [category, setCategory] = useState<AvatarCategory>(() => avatarCategoryOf(current));
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);

  async function save() {
    if (saving || chosen === current) return;
    setSaving(true);
    setFailure(null);
    try {
      const res = await api.updateAvatar(chosen);
      onSaved(res.avatar);
    } catch (e) {
      setFailure(describeFailure(e, a.avatarSaveFailed, lang));
      setSaving(false);
    }
  }

  const nameOf = (id: string) =>
    id === "initial" ? a.avatarDefaultName : (presetAvatarLabel(id, a) ?? id);

  return (
    <ConsoleDialog
      title={a.avatarDialogTitle}
      description={a.avatarHelp}
      failure={failure}
      onDismissFailure={() => setFailure(null)}
      busy={saving}
      lang={lang}
      className="sm:max-w-lg"
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            {t.common.cancel}
          </Button>
          <BusyButton
            onClick={() => void save()}
            disabled={saving || chosen === current}
            busy={saving}
            busyText={t.common.processing}
            variant="default"
          >
            {a.avatarSave}
          </BusyButton>
        </>
      }
    >
      <Tabs
        value={category}
        onValueChange={(value) => setCategory(value as AvatarCategory)}
        className="gap-4"
      >
        <TabsList aria-label={a.avatarCategoryLabel}>
          {AVATAR_CATEGORIES.map((cat) => (
            <TabsTrigger key={cat} value={cat} disabled={saving} className="px-3">
              {a.avatarCategories[cat]}
            </TabsTrigger>
          ))}
        </TabsList>
        {AVATAR_CATEGORIES.map((cat) => (
          <TabsContent key={cat} value={cat}>
            <RadioGroup
              aria-label={a.avatarDialogTitle}
              value={chosen}
              onValueChange={(value) => setChosen(value as string)}
              disabled={saving}
              className="grid-cols-8 p-1"
            >
              {categoryAvatarIds(cat).map((id) => (
                <Radio.Root
                  key={id}
                  value={id}
                  aria-label={nameOf(id)}
                  title={nameOf(id)}
                  data-avatar-option={id}
                  className="aspect-square rounded-full ring-offset-2 ring-offset-popover outline-none not-data-checked:hover:opacity-85 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring/50 data-checked:ring-2 data-checked:ring-primary"
                >
                  <Avatar avatar={id} loginId={loginId} size={48} className="!h-full !w-full" />
                </Radio.Root>
              ))}
            </RadioGroup>
          </TabsContent>
        ))}
      </Tabs>
    </ConsoleDialog>
  );
}
