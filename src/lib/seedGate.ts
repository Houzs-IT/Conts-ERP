export class SeedGate {
  private seededFor: string | null = null;
  due(id: string, hasData: boolean): boolean {
    if (!hasData || this.seededFor === id) return false;
    this.seededFor = id;
    return true;
  }
  again(): void { this.seededFor = null; }
}
