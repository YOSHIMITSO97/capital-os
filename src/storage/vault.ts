// The future crypto adapter owns the key and plaintext. No persistence here.
export interface UnlockedVault {
  lock(): void;
}

export class VaultGate {
  private current?: UnlockedVault;
  private generation = 0;

  lock() {
    this.generation++;
    const prior = this.current;
    this.current = undefined;
    prior?.lock();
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
