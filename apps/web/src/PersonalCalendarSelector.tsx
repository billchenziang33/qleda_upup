import { useState } from "react";
import { ArrowLeft, ArrowRight, CalendarDays, LockKeyhole } from "lucide-react";
import { personalCalendarOwners, type PersonalCalendarOwnerId } from "./personalCalendarOwners";

const billCalendarPassword = import.meta.env.VITE_BILL_CALENDAR_PASSWORD ?? "";

export function PersonalCalendarSelector({
  onExit,
  onSelect
}: {
  onExit: () => void;
  onSelect: (ownerId: PersonalCalendarOwnerId) => void;
}) {
  const [billPasswordOpen, setBillPasswordOpen] = useState(false);
  const [billPassword, setBillPassword] = useState("");
  const [billPasswordError, setBillPasswordError] = useState("");

  const handleOwnerSelect = (ownerId: PersonalCalendarOwnerId) => {
    if (ownerId === "bill") {
      setBillPassword("");
      setBillPasswordError("");
      setBillPasswordOpen(true);
      return;
    }
    onSelect(ownerId);
  };

  const closeBillPassword = () => {
    setBillPasswordOpen(false);
    setBillPassword("");
    setBillPasswordError("");
  };

  const submitBillPassword = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (billPassword !== billCalendarPassword) {
      setBillPasswordError("密码不正确，请重新输入。");
      return;
    }
    closeBillPassword();
    onSelect("bill");
  };

  return <main className="personal-owner-selector-shell">
    <header className="personal-owner-selector-header">
      <button type="button" className="portal-return-button" onClick={onExit}><ArrowLeft size={16} />Back to dashboard</button>
      <div className="personal-owner-selector-heading">
        <span>Private QLEDA Workspace</span>
        <h1>Choose a calendar</h1>
        <p>请选择要进入的个人日历。进入 Bill 日历前需要输入密码。</p>
      </div>
      <CalendarDays size={34} aria-hidden="true" />
    </header>
    <section className="personal-owner-selector-panel" aria-labelledby="personal-owner-selector-title">
      <div>
        <p className="eyebrow">Personal Calendar Access</p>
        <h2 id="personal-owner-selector-title">进入谁的日历？</h2>
      </div>
      <div className="personal-owner-selector-grid">
        {personalCalendarOwners.map((owner) => <button key={owner.id} type="button" className="personal-owner-option" onClick={() => handleOwnerSelect(owner.id)}>
          <span className="personal-owner-initials" aria-hidden="true">{owner.initials}</span>
          <span className="personal-owner-option-copy"><strong>{owner.name}</strong><span>打开 {owner.name} 的日历</span></span>
          <ArrowRight size={20} aria-hidden="true" />
        </button>)}
      </div>
    </section>
    {billPasswordOpen && <div className="personal-owner-password-backdrop" role="presentation" onMouseDown={closeBillPassword}>
      <section className="personal-owner-password-dialog bill-calendar-password" role="dialog" aria-modal="true" aria-labelledby="bill-calendar-password-title" onMouseDown={(event) => event.stopPropagation()}>
        <div className="personal-owner-password-icon" aria-hidden="true"><LockKeyhole size={22} /></div>
        <p className="eyebrow">Bill Calendar</p>
        <h2 id="bill-calendar-password-title">Bill 日历需要密码</h2>
        <p>请输入密码后进入 Bill 对应的个人日历。</p>
        <form onSubmit={submitBillPassword}>
          <label htmlFor="bill-calendar-password-input">密码</label>
          <input id="bill-calendar-password-input" type="password" value={billPassword} onChange={(event) => { setBillPassword(event.target.value); setBillPasswordError(""); }} autoFocus autoComplete="current-password" />
          {billPasswordError && <p className="personal-owner-password-error" role="alert">{billPasswordError}</p>}
          <div className="personal-owner-password-actions">
            <button type="button" className="portal-return-button" onClick={closeBillPassword}>取消</button>
            <button type="submit" className="submit-button">进入 Bill 日历</button>
          </div>
        </form>
      </section>
    </div>}
  </main>;
}
