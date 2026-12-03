"use client";

import { useState, useTransition, useCallback, useMemo } from "react";
import dynamic from "next/dynamic";
import { toast } from "sonner";
import { updateProfileAction } from "@/actions/profile";
import { ConfirmActionDialog } from "@/components/confirm-action-dialog";
import {
  SCHOOL_AND_GRADE_LOCK_MONTHS,
  SCHOOL_AND_GRADE_TRIAL_DAYS,
  SCHOOL_AND_GRADE_LOW_POINTS_THRESHOLD,
  canChangeSchoolSelection,
} from "@/lib/school-grade-lock";

// Lazy-load the KVKK / account-deletion dialog. It's only reachable from
// inside the Settings tab and pulls in a Radix dialog + confirm-input
// state machine — code-splitting keeps it out of the initial profile JS.
const DangerZone = dynamic(() => import("./danger-zone").then((m) => m.DangerZone), {
  ssr: false,
  loading: () => null,
});

// `ProfileSchoolSelector` is only rendered inside the Settings tab, which
// is not the default view. Deferring its ~10 kB of JS plus its downstream
// network fetch for the schools catalog keeps the initial Analytics tab
// render path lean — users who only glance at their stats never pay for it.
const ProfileSchoolSelector = dynamic(
  () => import("./profile-school-selector").then((m) => m.ProfileSchoolSelector),
  {
    ssr: false,
    loading: () => (
      <div className="h-11 w-full animate-pulse rounded-lg bg-muted" aria-hidden />
    ),
  },
);
import { Button } from "@/components/ui/button";
import { AvatarGenerator } from "random-avatar-generator";
import Image from "next/image";
import { School } from "@/types";
import { normalizeAvatarUrl } from "@/utils/avatar";
import StreakCalendarAdvanced from "@/components/streak-calendar";
import {
  checkStreakRequirement,
  getStreakRequirementMessage,
  STREAK_REQUIREMENTS,
} from "@/utils/streak-requirements";
import {
  Settings,
  Zap,
  Lock,
  LogOut,
} from "lucide-react";
import { useSecureLogout } from "@/hooks/use-secure-logout";
import { ProfileLearningPath } from "./profile-learning-path";

type ProfileProps = {
  userName: string;
  userImageSrc: string;
  schoolId: number | null;
  istikrar: number;
  dailyTarget: number;
  startDate: string;
  /** Muafiyet hesabı için: <500 puanlı kullanıcılarda kilit yok. */
  points?: number;
  profileEditingUnlocked?: boolean;
  studyBuddyUnlocked?: boolean;
  codeShareUnlocked?: boolean;
  learningPath?: string | null;
  studentGrade?: number | null;
  onboardingCompletedAt?: Date | string | null;
  learningPathLastSetAt?: Date | string | null;
  learningPathChangeCount?: number;
  schoolChangeLockedUntil?: Date | string | null;
  studentGradeChangeLockedUntil?: Date | string | null;
};

export default function ProfilePageClient({
  profile,
  allSchools,
}: {
  profile: ProfileProps;
  allSchools: School[];
}) {
  const [activeTab, setActiveTab] = useState<"analytics" | "settings">("analytics");
  const [username, setUsername] = useState(profile.userName || "Anonymous");
  const [avatarUrl, setAvatarUrl] = useState(normalizeAvatarUrl(profile.userImageSrc));
  const [dailyTarget, setDailyTarget] = useState(profile.dailyTarget || 50);
  const [selectedSchoolId, setSelectedSchoolId] = useState<number | null>(profile.schoolId ?? null);
  const [selectedSchoolName, setSelectedSchoolName] = useState<string | null>(null);
  const [schoolConfirmOpen, setSchoolConfirmOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const { logout, isLoggingOut } = useSecureLogout();

  const userAchievements = {
    profileEditingUnlocked: profile.profileEditingUnlocked,
    studyBuddyUnlocked: profile.studyBuddyUnlocked,
    codeShareUnlocked: profile.codeShareUnlocked,
  };

  const canChangeUsername = checkStreakRequirement(profile.istikrar, "USERNAME_CHANGE", userAchievements);
  const canChangeDailyGoal = checkStreakRequirement(profile.istikrar, "DAILY_GOAL_CHANGE", userAchievements);
  const canChangeAvatar = checkStreakRequirement(profile.istikrar, "AVATAR_CHANGE", userAchievements);
  const canSelectSchool = checkStreakRequirement(profile.istikrar, "SCHOOL_SELECTION", userAchievements);

  const generator = useMemo(() => new AvatarGenerator(), []);
  const isExternalAvatar = avatarUrl.startsWith("http");

  const schoolLockUntil = useMemo(() => {
    return profile.schoolChangeLockedUntil
      ? new Date(profile.schoolChangeLockedUntil)
      : null;
  }, [profile.schoolChangeLockedUntil]);

  // Server tarafı `applySchoolChangeWithLock` ile aynı muafiyet mantığını
  // burada da çalıştırıyoruz; aksi halde UI "kilitli" derdi ama kullanıcı
  // "Kaydet"e basınca server allow ederdi (UI ↔ server tutarsızlığı).
  const onboardingCompletedAtDate = useMemo(() => {
    if (!profile.onboardingCompletedAt) return null;
    return profile.onboardingCompletedAt instanceof Date
      ? profile.onboardingCompletedAt
      : new Date(profile.onboardingCompletedAt);
  }, [profile.onboardingCompletedAt]);

  const schoolPolicyDecision = useMemo(() => {
    return canChangeSchoolSelection(
      new Date(),
      schoolLockUntil,
      profile.schoolId,
      // Doğru sonuç için "değişim varmış gibi" kontrol; sadece muafiyet/kilit
      // bilgisini almak istiyoruz, gerçek hedef id önemli değil.
      profile.schoolId != null ? -1 : 1,
      {
        onboardingCompletedAt: onboardingCompletedAtDate,
        totalPoints: profile.points ?? 0,
      },
    );
  }, [
    schoolLockUntil,
    profile.schoolId,
    onboardingCompletedAtDate,
    profile.points,
  ]);

  const schoolChangeBlockedByPolicy =
    !schoolPolicyDecision.allowed && profile.schoolId != null;
  const schoolPolicyExemption = schoolPolicyDecision.allowed
    ? schoolPolicyDecision.exemption ?? null
    : null;

  // Trial penceresi kaç gün kaldı (UI rozeti için).
  const schoolTrialDaysLeft = useMemo(() => {
    if (!onboardingCompletedAtDate) return null;
    const end = new Date(onboardingCompletedAtDate.getTime());
    end.setDate(end.getDate() + SCHOOL_AND_GRADE_TRIAL_DAYS);
    const ms = end.getTime() - Date.now();
    if (ms <= 0) return null;
    return Math.max(1, Math.ceil(ms / (24 * 60 * 60 * 1000)));
  }, [onboardingCompletedAtDate]);

  /** İstikrar veya 6 ay okul politikası — seçici kilitli; toast ile uyarı yerine UI kilitli. */
  const schoolInteractionLocked =
    !canSelectSchool || schoolChangeBlockedByPolicy;

  const handleRandomAvatar = useCallback(() => {
    if (!canChangeAvatar) {
      toast.error(getStreakRequirementMessage("AVATAR_CHANGE"));
      return;
    }
    try {
      setAvatarUrl(generator.generateRandomAvatar());
      toast.success("Yeni avatar oluşturuldu!");
    } catch {
      toast.error("Avatar oluşturulurken bir hata oluştu.");
    }
  }, [generator, canChangeAvatar]);

  /**
   * Asıl yazma çağrısı. Tüm validation `handleSave`'de yapılır; bu helper
   * sadece DB'ye yazar ve toast tetikler. Okul değişimi olduğunda araya
   * onay diyaloğu girer (`handleSave` → setSchoolConfirmOpen → confirm →
   * `runSave`); diğer alanlar değişiyorsa doğrudan `runSave` çağrılır.
   */
  const runSave = useCallback(
    (schoolToSave: number | null) => {
      startTransition(() => {
        updateProfileAction(username.trim(), avatarUrl, schoolToSave, dailyTarget)
          .then(() => toast.success("Profil güncellendi!"))
          .catch((err) => {
            toast.error(err.message || "Profil güncellenirken hata oluştu.");
          });
      });
    },
    [username, avatarUrl, dailyTarget],
  );

  const handleSave = useCallback(() => {
    if (username.trim() !== profile.userName && !canChangeUsername) {
      toast.error(getStreakRequirementMessage("USERNAME_CHANGE"));
      return;
    }
    if (avatarUrl !== profile.userImageSrc && !canChangeAvatar) {
      toast.error(getStreakRequirementMessage("AVATAR_CHANGE"));
      return;
    }
    if (dailyTarget !== profile.dailyTarget && !canChangeDailyGoal) {
      toast.error(getStreakRequirementMessage("DAILY_GOAL_CHANGE"));
      return;
    }
    if (selectedSchoolId !== profile.schoolId && !canSelectSchool) {
      toast.error(getStreakRequirementMessage("SCHOOL_SELECTION"));
      return;
    }
    if (!username.trim()) {
      toast.error("Kullanıcı adı boş olamaz.");
      return;
    }

    let schoolToSave = profile.schoolId;
    if (selectedSchoolId !== profile.schoolId) {
      if (!canSelectSchool) return;
      schoolToSave = selectedSchoolId;
    }
    if (!profile.schoolId && !selectedSchoolId && canSelectSchool) {
      toast.error("Lütfen bir okul seçin!");
      return;
    }
    if (
      selectedSchoolId !== profile.schoolId &&
      schoolChangeBlockedByPolicy
    ) {
      return;
    }

    // Okul değişimi (yeni veya farklı okul) için onay diyaloğu — geri alınması
    // 6 ay sürdüğü için kullanıcının "yanlışlıkla kaydetme" senaryosunu
    // engelleriz. İlk atama (profile.schoolId == null) için de uyarıyı
    // gösteriyoruz; "deneme süresi" muafiyeti server tarafında, ama kullanıcı
    // yine bilinçli onay versin.
    const schoolChanging =
      selectedSchoolId !== profile.schoolId && selectedSchoolId !== null;
    if (schoolChanging) {
      setSchoolConfirmOpen(true);
      return;
    }

    runSave(schoolToSave);
  }, [
    username,
    avatarUrl,
    selectedSchoolId,
    dailyTarget,
    canChangeUsername,
    canChangeAvatar,
    canChangeDailyGoal,
    canSelectSchool,
    profile,
    schoolChangeBlockedByPolicy,
    runSave,
  ]);

  const dailyTargetOptions = useMemo(
    () => [25, 50, 75, 100, 150, 200, 250, 300].map((v) => ({ value: v, label: `${v} puan` })),
    []
  );

  return (
    <div className="flex flex-row-reverse gap-[48px] px-3 sm:px-6">
      <div className="flex-1 pb-10">
        {/* Profile Header */}
        <div className="flex flex-row items-center gap-4 sm:gap-6 mb-6">
          <div className="relative w-16 h-16 sm:w-24 sm:h-24 shrink-0">
            <Image
              src={avatarUrl}
              alt="Avatar"
              fill
              sizes="96px"
              className="rounded-full border-4 border-card object-cover shadow-lg"
              priority
              unoptimized={isExternalAvatar}
              onError={() => setAvatarUrl(normalizeAvatarUrl(null))}
            />
          </div>
          <div className="text-left flex-1 min-w-0">
            <h1 className="truncate text-xl font-bold text-foreground sm:text-2xl">
              {profile.userName}
            </h1>
            <div className="flex flex-wrap items-center justify-start gap-3 mt-2">
              <div className="flex items-center gap-1.5 text-sm text-suk-warning">
                <Zap className="h-4 w-4" />
                <span className="font-semibold">{profile.istikrar} gün</span>
              </div>
            </div>
          </div>
        </div>

        {/* Tabs */}
        <div className="mb-6 flex gap-1 rounded-2xl border-2 border-border p-1">
          <button
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs transition-all sm:text-sm ${
              activeTab === "analytics"
                ? "bg-muted font-bold text-foreground"
                : "font-medium text-muted-foreground hover:text-foreground"
            }`}
            onClick={() => setActiveTab("analytics")}
          >
            <Zap className="h-4 w-4" />
            İstikrar
          </button>
          <button
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs transition-all sm:text-sm ${
              activeTab === "settings"
                ? "bg-muted font-bold text-foreground"
                : "font-medium text-muted-foreground hover:text-foreground"
            }`}
            onClick={() => setActiveTab("settings")}
          >
            <Settings className="h-4 w-4" />
            Ayarlar
          </button>
        </div>

        {/* Analytics Tab */}
        {activeTab === "analytics" && (
          <div className="space-y-6">
            {/* Streak Calendar */}
            <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
              <h3 className="mb-3 flex items-center gap-2 font-bold text-foreground">
                <Zap className="h-4 w-4 text-suk-warning" />
                İstikrar Takvimi
              </h3>
              <StreakCalendarAdvanced startDate={profile.startDate} />
            </div>

          </div>
        )}
        

        {/* Settings Tab */}
        {activeTab === "settings" && (
          <div className="mx-auto max-w-xl space-y-5 rounded-xl border border-border bg-card p-5 sm:p-6">

            {/* Avatar */}
            <div className="flex flex-col items-center space-y-3">
              <div className="relative h-32 w-32 overflow-hidden rounded-full border-4 border-border shadow-md sm:h-36 sm:w-36">
                <Image
                  src={avatarUrl}
                  alt="Avatar"
                  fill
                  sizes="144px"
                  className="object-cover"
                  priority
                  unoptimized={isExternalAvatar}
                  onError={() => setAvatarUrl(normalizeAvatarUrl(null))}
                />
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={handleRandomAvatar}
                disabled={pending || !canChangeAvatar}
              >
                Rastgele Avatar Oluştur
              </Button>
              {!canChangeAvatar && (
                <LockedHint days={STREAK_REQUIREMENTS.AVATAR_CHANGE} label="Avatar değiştirmek" streak={profile.istikrar} />
              )}
            </div>

            {/* Username */}
            <FieldGroup label="Kullanıcı Adı" locked={!canChangeUsername} days={STREAK_REQUIREMENTS.USERNAME_CHANGE} lockLabel="Kullanıcı adı değiştirmek" streak={profile.istikrar}>
              <input
                className={`w-full rounded-lg border p-2.5 text-sm focus:outline-none focus:ring-1 ${
                  !canChangeUsername
                    ? "cursor-not-allowed border-border bg-muted text-muted-foreground"
                    : "border-input focus:border-suk-payment focus:ring-suk-payment/25"
                }`}
                value={username}
                onChange={(e) => canChangeUsername && setUsername(e.target.value)}
                maxLength={30}
                disabled={!canChangeUsername}
              />
            </FieldGroup>

            {/* Daily Target */}
            <FieldGroup label="Günlük Hedef" locked={!canChangeDailyGoal} days={STREAK_REQUIREMENTS.DAILY_GOAL_CHANGE} lockLabel="Günlük hedef değiştirmek" streak={profile.istikrar}>
              <select
                className={`w-full rounded-lg border p-2.5 text-sm focus:outline-none focus:ring-1 ${
                  !canChangeDailyGoal
                    ? "cursor-not-allowed border-border bg-muted text-muted-foreground"
                    : "border-input focus:border-suk-payment focus:ring-suk-payment/25"
                }`}
                value={dailyTarget}
                onChange={(e) => canChangeDailyGoal && setDailyTarget(parseInt(e.target.value))}
                disabled={!canChangeDailyGoal}
              >
                {dailyTargetOptions.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </FieldGroup>

            {profile.onboardingCompletedAt && (
              <ProfileLearningPath
                initialPath={profile.learningPath ?? null}
                initialGrade={profile.studentGrade ?? null}
                learningPathLastSetAt={profile.learningPathLastSetAt ?? null}
                learningPathChangeCount={profile.learningPathChangeCount ?? 0}
                onboardingCompletedAt={profile.onboardingCompletedAt}
                studentGradeChangeLockedUntil={profile.studentGradeChangeLockedUntil ?? null}
                totalPoints={profile.points ?? 0}
              />
            )}

            {/* Okul: istikrar veya 6 ay kilidi — sınıf kilidiyle aynı görsel (kilit + tarih). */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Okul
              </label>
              <ProfileSchoolSelector
                schools={allSchools}
                initialSchoolId={selectedSchoolId}
                onSelect={(id, details) => {
                  setSelectedSchoolId(id);
                  setSelectedSchoolName(details?.name ?? null);
                }}
                disabled={schoolInteractionLocked}
              />
              {!canSelectSchool && (
                <LockedHint
                  days={STREAK_REQUIREMENTS.SCHOOL_SELECTION}
                  label="Okul seçmek"
                  streak={profile.istikrar}
                />
              )}

              {/* Muafiyet bildirimleri — server ile aynı karar. */}
              {canSelectSchool &&
                schoolPolicyExemption === "trial" &&
                schoolTrialDaysLeft != null && (
                  <p className="mt-2 flex items-start gap-1.5 rounded-lg border border-suk-brand/30 bg-suk-brand-soft/60 px-2 py-1.5 text-xs text-suk-brand-border">
                    <span className="mt-0.5">✨</span>
                    <span>
                      <strong>Deneme süresi aktif</strong> — {schoolTrialDaysLeft} gün kaldı.
                      Bu süre boyunca okul değişimi serbest, kilit başlamaz.
                    </span>
                  </p>
                )}
              {canSelectSchool && schoolPolicyExemption === "low_points" && (
                <p className="mt-2 flex items-start gap-1.5 rounded-lg border border-suk-brand/30 bg-suk-brand-soft/60 px-2 py-1.5 text-xs text-suk-brand-border">
                  <span className="mt-0.5">✨</span>
                  <span>
                    Puanın {SCHOOL_AND_GRADE_LOW_POINTS_THRESHOLD} altında olduğu sürece
                    okul değişimi serbest. Eşik geçilince {SCHOOL_AND_GRADE_LOCK_MONTHS} ay
                    kuralı uygulanır.
                  </span>
                </p>
              )}

              {canSelectSchool && schoolChangeBlockedByPolicy && schoolLockUntil && (
                <p className="mt-2 flex items-start gap-1.5 text-xs text-suk-danger">
                  <Lock className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                  Okul değişikliği için{" "}
                  <strong>{schoolLockUntil.toLocaleDateString("tr-TR")}</strong> tarihine kadar
                  beklemelisin ({SCHOOL_AND_GRADE_LOCK_MONTHS} ay kuralı).
                </p>
              )}
            </div>

            <Button
              variant="primary"
              size="lg"
              className="w-full"
              onClick={handleSave}
              disabled={pending || !username.trim()}
            >
              {pending ? "Kaydediliyor..." : "Kaydet"}
            </Button>

            {/* Account */}
            <div className="border-t border-border pt-4">
              <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Hesap</h3>
              <button
                onClick={() => logout({ showToast: true, redirectTo: "/login" })}
                disabled={isLoggingOut}
                className="flex w-full items-center gap-2 rounded-xl border border-suk-danger/25 bg-suk-danger-soft px-4 py-3 text-sm font-medium text-suk-danger transition-colors hover:bg-suk-danger-soft/80 disabled:opacity-50"
              >
                <LogOut className="h-4 w-4" />
                {isLoggingOut ? "Çıkış yapılıyor..." : "Çıkış Yap"}
              </button>
            </div>

            {/* KVKK / GDPR: permanent account deletion. Separated from the
                regular logout button to emphasise irreversibility. */}
            <DangerZone username={username} />
          </div>
        )}
      </div>

      {/* Okul değişimi onay diyaloğu — 6 ay kuralı + seçilen okul net özet. */}
      <ConfirmActionDialog
        open={schoolConfirmOpen}
        onOpenChange={setSchoolConfirmOpen}
        title={profile.schoolId == null ? "Okul seç" : "Okulu değiştir"}
        description={
          <>
            <span className="block mb-2">
              {profile.schoolId == null ? "Şu okula geçilecek:" : "Yeni okul:"}{" "}
              <strong className="text-foreground">
                {selectedSchoolName ?? "(seçilen okul)"}
              </strong>
            </span>
            <span className="block text-xs text-suk-warning-soft-fg">
              Lider tablosunun adil kalması için okul değişimi genelde her{" "}
              {SCHOOL_AND_GRADE_LOCK_MONTHS} ayda bir yapılabilir. Yeni hesaplar
              için ilk hafta deneme süresi vardır; emin değilsen sonra değiştirebilirsin.
            </span>
          </>
        }
        confirmLabel={profile.schoolId == null ? "Okulu kaydet" : "Evet, değiştir"}
        cancelLabel="Vazgeç"
        confirmVariant="primary"
        pending={pending}
        onConfirm={() => {
          setSchoolConfirmOpen(false);
          runSave(selectedSchoolId);
        }}
      />
    </div>
  );
}

/* ─── Helper components ─── */

function FieldGroup({ label, locked, days, lockLabel, streak = 0, children }: {
  label: string;
  locked: boolean;
  days: number;
  lockLabel: string;
  streak?: number;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</label>
      {children}
      {locked && <LockedHint days={days} label={lockLabel} streak={streak} />}
    </div>
  );
}

function LockedHint({ days, label, streak = 0 }: { days: number; label: string; streak?: number }) {
  if (days <= 0) {
    return null;
  }
  const pct = Math.min(Math.round((streak / days) * 100), 100);
  return (
    <div className="space-y-1 mt-1">
      <p className="flex items-center justify-between text-xs text-suk-warning">
        <span className="flex items-center gap-1">
          <Lock className="h-3 w-3" />
          {label} için {days} günlük istikrar gerekli
        </span>
        <span className="font-semibold">{streak}/{days}</span>
      </p>
      <div className="h-1.5 overflow-hidden rounded-full bg-suk-warning-soft">
        <div className="h-full rounded-full bg-suk-warning transition-all" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

