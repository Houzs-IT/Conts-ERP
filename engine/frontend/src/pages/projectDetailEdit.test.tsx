import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ProjectDetail } from "./Projects";

const PROJECT = {
  id: 157,
  code: "HZ-157",
  name: "Test Project",
  stage: "confirmed",
  status: "active",
  brand: "HOUZS",
  event_type_id: null,
  start_date: "2026-08-01",
  end_date: "2026-08-05",
  booth_no: "A12",
  venue: "MITEC",
  venue_address: null,
  state: "KL",
  organizer: "Organizer Sdn Bhd",
  size_sqm: 36,
  pic_id: null,
  pic_name: null,
  pic_phone: null,
  archived_at: null,
  progress_pct: 40,
  duration_days: 5,
  payment_status: "not_started",
  setup_crew: null,
  dismantle_crew: null,
  banner_message: null,
  banner_tone: null,
  notes: null,
  notion_url: null,
};

const DETAIL = {
  project: PROJECT,
  checklist: [],
  sections: [],
  section_progress: [],
  activity: [],
  trips: [],
  attachments: [],
  finance_lines: [],
  finance: null,
  sales_attendees: [],
  _access: { level: "full", pms: { canEdit: true, canFinancial: true } },
};

let lookupDelayMs = 0;

vi.mock("../api/client", async () => {
  const actual = await vi.importActual<any>("../api/client");
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  return {
    ...actual,
    api: {
      get: vi.fn(async (path: string) => {
        if (/^\/api\/projects\/\d+$/.test(path)) return DETAIL;
        if (lookupDelayMs) await wait(lookupDelayMs);
        if (path.startsWith("/api/projects/brands")) return { data: ["HOUZS", "AKEMI"] };
        if (path.startsWith("/api/projects/event-types")) return { data: [] };
        if (path.startsWith("/api/projects/venues"))
          return { data: [{ id: 1, name: "MITEC", state: "KL" }] };
        if (path.startsWith("/api/projects/sales-rep-options")) return { data: [] };
        if (path.startsWith("/api/users")) return { users: [] };
        return { data: [] };
      }),
      post: vi.fn(async () => ({ ok: true })),
      patch: vi.fn(async () => ({ ok: true })),
      del: vi.fn(async () => ({ ok: true })),
      openHtml: vi.fn(async () => {}),
      upload: vi.fn(async () => ({ ok: true })),
    },
  };
});

vi.mock("../auth/AuthContext", () => ({
  useAuth: () => ({
    user: {
      id: 1,
      name: "Owner",
      email: "owner@example.com",
      permissions: ["*"],
      position_name: "Super Admin",
      department_name: "Management",
      page_access: {},
      project_finance_viewer: true,
      product_cost_viewer: true,
    },
    loading: false,
    hasUsers: true,
    can: () => true,
    canAny: () => true,
    canAll: () => true,
    pageAccess: () => "full",
    reload: async () => {},
    login: async () => ({ kind: "ok" }),
    verifyTotpLogin: async () => {},
    logout: async () => {},
    bootstrap: async () => {},
    acceptInvite: async () => {},
  }),
  AuthProvider: ({ children }: any) => children,
}));

vi.mock("../hooks/useToast", () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }),
  ToastProvider: ({ children }: any) => children,
}));

vi.mock("../hooks/useDialog", () => ({
  useDialog: () => ({
    confirm: async () => true,
    prompt: async () => null,
    alert: async () => {},
  }),
  DialogProvider: ({ children }: any) => children,
}));

function renderDetail() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: Infinity } },
  });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/projects/157"]}>
        <Routes>
          <Route path="/projects/:id" element={<ProjectDetail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function clickEditOnce() {
  const user = userEvent.setup();
  const btn = await screen.findByRole("button", { name: /edit/i });
  await user.click(btn);
}

describe("ProjectDetail — Edit project details", () => {
  afterEach(() => {
    cleanup();
    lookupDelayMs = 0;
  });

  it("enters edit mode on the FIRST click", async () => {
    await renderDetail();
    await clickEditOnce();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /done/i })).toBeTruthy();
    });
    expect(screen.getByText("Brand")).toBeTruthy();
  });

  it("shows only Start, End, Size, Booth and Rental until Edit is clicked", async () => {
    await renderDetail();
    await screen.findByText("Start");

    for (const shown of ["Start", "End", "Size · sqm", "Booth", "Rental · RM"]) {
      expect(screen.getByText(shown), `${shown} must be on the resting strip`).toBeTruthy();
    }
    expect(screen.getByText("A12"), "the booth number must render at rest").toBeTruthy();
    for (const hidden of ["Venue *", "State", "Organizer", "Contractor", "Brand"]) {
      expect(screen.queryByText(hidden), `${hidden} must be behind Edit`).toBeNull();
    }

    await clickEditOnce();

    await waitFor(() => expect(screen.getByText("Venue *")).toBeTruthy());
    for (const revealed of ["State", "Organizer", "Contractor", "Brand"]) {
      expect(screen.getByText(revealed), `${revealed} must appear in edit mode`).toBeTruthy();
    }
    for (const kept of ["Start", "End", "Size · sqm", "Booth", "Rental · RM"]) {
      expect(screen.getByText(kept), `${kept} must stay in edit mode`).toBeTruthy();
    }
  });

  it("stays in edit mode when the lookup queries resolve after the click", async () => {
    lookupDelayMs = 150;
    await renderDetail();
    await clickEditOnce();

    await new Promise((r) => setTimeout(r, 400));
    expect(screen.queryByRole("button", { name: /^edit$/i })).toBeNull();
    expect(screen.getByRole("button", { name: /done/i })).toBeTruthy();
  });
});
