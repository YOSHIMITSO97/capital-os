// The future crypto adapter owns the key and plaintext. No persistence here.
export interface UnlockedVault {
  lock(): void;
}

// In-memory only. This explains the current lock, never authorizes an unlock.
type LockReason =
  | "start"
  | "local"
  | "idle"
  | "background"
  | "network"
  | "verification"
  | "session";

export class VaultGate {
  private current?: UnlockedVault;
  private generation = 0;
  private lastReason: LockReason = "start";

  private listeners = new Set<() => void>();
  epoch = () => this.generation;
  reason = () => this.lastReason;
  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => {
      this.listeners.delete(notify);
    };
  };
  attach(handle: UnlockedVault) {
    if (this.current === handle) return;
    this.current?.lock();
    this.current = handle;
  }
  lock(reason: LockReason = "local") {
    if (this.current || reason !== "local") this.lastReason = reason;
    this.generation++;
    const prior = this.current;
    this.current = undefined;
    try {
      prior?.lock();
    } finally {
      for (const notify of this.listeners) notify();
    }
  }

  // Session authorization alone never unlocks the vault. The supplied
  // operation must independently authenticate and unwrap the local key.
  async unlock(
    verifyOnline: () => Promise<boolean>,
    open: () => Promise<UnlockedVault>,
  ) {
    this.lock();
    const ticket = this.generation;
    if (!(await verifyOnline()) || ticket !== this.generation) return false;
    const vault = await open();
    if (ticket !== this.generation) {
      vault.lock();
      return false;
    }
    this.current = vault;
    return true;
  }
}
export const personalVault = new VaultGate();

// A lease deliberately contains no keys. The UI is remounted for each generation.
export function lease() {
  const generation = personalVault.epoch();
  return () => {
    if (
      generation !== personalVault.epoch() ||
      document.hidden ||
      localStorage.getItem("capital-pending-logout") ||
      localStorage.getItem("capital-denied")
    )
      throw Error("Доступ закрыт");
  };
}
