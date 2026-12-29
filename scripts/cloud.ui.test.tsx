// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { afterEach, expect, test, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { readFileSync } from "node:fs";
import { bindAccount, accountKey } from "../src/account";
import { newProject } from "../src/model";
import { pricedProject } from "../src/exchange";
import { regionPreset } from "../src/region";
import { allProjects, deleteProject, getProject, save } from "../src/io";
import App from "../src/App";
import { CloudProjects } from "../src/CloudProjects";
import { cloudBackups } from "../src/cloud";
import {
  makeSampleItems,
  makeSampleRates,
  makeSampleSheets,
} from "../src/sampleLayout";

vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({
    promise: Promise.resolve({
      numPages: 2,
      getPage: async () => ({
        getViewport: () => ({ width: 1000, height: 650 }),
        render: () => ({ promise: Promise.resolve() }),
      }),
    }),
  }),
}));
afterEach(async () => {
  cleanup();
  for (const project of await allProjects()) await deleteProject(project.id);
  localStorage.clear();
});
const owner = crypto.randomUUID();
bindAccount(owner);

test("cloud restore keeps the working copy, frozen sheets and PDFs, and deletion needs confirmation", async () => {
  const project = newProject("QA building", "Lahore");
  project.documents.A = readFileSync(
    "public/samples/ductledger-rev-a.pdf",
  ).toString("base64");
  Object.assign(project.revs[0], {
    frozen: true,
    items: makeSampleItems("A"),
    sheets: makeSampleSheets("A"),
    rates: makeSampleRates("A"),
  });
  project.regionalSettings = regionPreset("AE");
  project.exchange = {
    original: "PKR",
    from: "PKR",
    to: "AED",
    checkedAt: "2026-10-19T09:45:00.000Z",
    rates: { USD: 1, PKR: 300, AED: 3.75, GBP: 0.75, EUR: 0.9 },
  };
  await save(project);
  localStorage.setItem(accountKey("dl-active"), project.id);
  const objects = new Map<string, ArrayBuffer>();
  const api = {
    list: async () => ({
      data: [...objects].map(([name, data]) => ({
        name: name.split("/")[1],
        created_at: new Date().toISOString(),
        metadata: { size: data.byteLength },
      })),
    }),
    upload: async (path: string, data: ArrayBuffer) => {
      objects.set(path, data);
      return { error: null };
    },
    download: async (path: string) => ({
      data: new Blob([objects.get(path)!]),
    }),
    remove: async ([path]: string[]) => ({
      data: objects.delete(path) ? [{}] : [],
    }),
  };
  const client = { storage: { from: () => api } } as any;
  render(<App cloudClient={client} />);
  const click = (name: string | RegExp) =>
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name }),
    );
  await screen.findByText("Synced to cloud", {}, { timeout: 5000 });
  expect(objects.size).toBe(1);
  expect([...objects.keys()][0]).toContain("/auto_import_v2_" + project.id);
  fireEvent.click(await screen.findByRole("button", { name: "Projects" }));
  click("Cloud backups");
  await screen.findByText(/Automatic ·/);
  click("Save to cloud");
  await screen.findByText(/Backup saved/);
  expect([...objects.keys()][0]).toMatch(new RegExp("^" + owner + "/"));
  const manual = () => within(screen.getByText(/Manual ·/).closest("li")!);
  fireEvent.click(manual().getByRole("button", { name: "Restore" }));
  await screen.findByText("Cloud backup opened as a new project.");
  const fresh = localStorage.getItem(accountKey("dl-active"))!;
  expect(fresh).not.toBe(project.id);
  await waitFor(async () =>
    expect((await getProject(fresh))?.documents).toEqual(project.documents),
  );
  expect((await getProject(fresh))?.revs).toEqual(
    JSON.parse(JSON.stringify(project.revs)),
  );
  const restored = (await getProject(fresh))!;
  expect(restored.exchange).toEqual(project.exchange);
  expect(pricedProject(restored).revs[0].rates[0].rate).toBe(31.25);
  expect(await getProject(project.id)).toEqual(project);
  await screen.findByText("Synced to cloud", {}, { timeout: 5000 });
  expect(
    [...objects.keys()].some((key) => key.includes("auto_v2_" + fresh)),
  ).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Cloud backups" }));
  await screen.findByText(/Manual ·/);
  fireEvent.click(
    manual().getByRole("button", { name: /Delete cloud backup/ }),
  );
  click("Cancel");
  expect(objects.size).toBe(3);
  fireEvent.click(
    manual().getByRole("button", { name: /Delete cloud backup/ }),
  );
  click("Delete backup");
  await screen.findByText("Cloud backup deleted.");
  expect(objects.size).toBe(2);
  expect(await getProject(fresh)).toBeTruthy();
});

test("an invalid backup or a failed upload cannot replace a local project", async () => {
  const restore = vi.fn();
  const cloud = {
    list: async () => ({
      more: false,
      items: [
        { name: "Test", created: "2026-01-01", key: "copy.gz", bytes: 63 },
      ],
    }),
    download: async () => ({ version: 2 }),
    remove: vi.fn(),
    upload: async () => {
      throw Error("Upload interrupted.");
    },
  };
  render(
    <CloudProjects
      cloud={cloud}
      project={newProject("Working", "")}
      restore={restore}
      close={vi.fn()}
    />,
  );
  fireEvent.click(await screen.findByText("Restore"));
  await screen.findByText(/Invalid backup/);
  fireEvent.click(screen.getByText("Save to cloud"));
  await screen.findByText(/Upload interrupted/);
  expect(restore).not.toHaveBeenCalled();
});

test("invalid object paths never reach storage", async () => {
  const download = vi.fn();
  const cloud = cloudBackups(
    { storage: { from: () => ({ download }) } } as any,
    "user-a",
  );
  await expect(cloud.download("../other/file.gz")).rejects.toThrow(
    "Invalid backup name",
  );
  expect(download).not.toHaveBeenCalled();
});

test("edits upload automatically, survive an offline reload, and respect pause and resume", async () => {
  const p = newProject("Automatic upload", "Karachi");
  await save(p);
  localStorage.setItem(accountKey("dl-active"), p.id);
  const objects = new Map<string, ArrayBuffer>();
  const api = {
    list: async () => ({
      data: [...objects].map(([path]) => ({
        name: path.split("/")[1],
        created_at: new Date().toISOString(),
      })),
    }),
    upload: vi.fn(async (path: string, data: ArrayBuffer) => {
      objects.set(path, data);
      return { error: null };
    }),
    remove: async ([path]: string[]) => ({
      data: objects.delete(path) ? [{}] : [],
    }),
  };
  const client = { storage: { from: () => api } } as any;
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const edit = async (region: string) => {
    fireEvent.click(
      await screen.findByRole("button", { name: /Project settings/ }),
    );
    fireEvent.change(screen.getByLabelText("Region"), {
      target: { value: region },
    });
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Close dialog",
      }),
    );
    await waitFor(async () =>
      expect((await getProject(p.id))?.regionalSettings?.region).toBe(region),
    );
  };
  try {
    const app = render(<App cloudClient={client} />);
    await edit("UK");
    await screen.findByText("Offline · Saved locally");
    app.unmount();
    render(<App cloudClient={client} />);
    await screen.findByText("Offline · Saved locally");
    expect(api.upload).not.toHaveBeenCalled();
    online.mockReturnValue(true);
    fireEvent(window, new Event("online"));
    await screen.findByText("Synced to cloud");
    expect(api.upload).toHaveBeenCalledTimes(1);
    const first = [...objects.keys()][0];
    expect(first).toMatch(/\/auto_/);
    fireEvent.click(screen.getByRole("button", { name: "Cloud backups" }));
    await screen.findByText(/Automatic ·/);
    fireEvent.click(screen.getByText("Pause auto-sync"));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Close dialog",
      }),
    );
    await edit("US");
    fireEvent(window, new Event("online"));
    expect(api.upload).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Cloud backups" }));
    fireEvent.click(screen.getByText("Resume auto-sync"));
    await waitFor(() => expect(objects.has(first)).toBe(false));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Close dialog",
      }),
    );
    await edit("PK");
    await edit("EU");
    await screen.findByText("Synced to cloud", {}, { timeout: 5000 });
    expect(objects.size).toBe(1);
    expect(api.upload).toHaveBeenCalledTimes(3);
    const latest = await new Response(
      new Blob([...objects.values()])
        .stream()
        .pipeThrough(new DecompressionStream("gzip")),
    ).json();
    expect(latest.regionalSettings.region).toEqual("EU");
  } finally {
    online.mockRestore();
  }
});

test("sign-in uploads local-only files while keeping the latest edited project active across devices", async () => {
  const previous = newProject("Local only", "Hyderabad");
  const first = newProject("First drawing", "Karachi");
  const second = newProject("Second drawing", "Lahore");
  await save(previous);
  localStorage.setItem(accountKey("dl-active"), previous.id);
  const files = new Map<string, ArrayBuffer>();
  const api = {
    list: vi.fn(async () => ({
      data: [...files.keys()].reverse().map((path) => ({
        name: path.split("/")[1],
        created_at: new Date().toISOString(),
      })),
    })),
    upload: vi.fn(async (path: string, data: ArrayBuffer) => {
      files.set(path, data);
      return { error: null };
    }),
    download: vi.fn(async (path: string) => ({
      data: new Blob([files.get(path)!]),
    })),
    remove: async ([path]: string[]) => ({
      data: files.delete(path) ? [{}] : [],
    }),
  };
  const client = { storage: { from: () => api } } as any;
  const writer = cloudBackups(client, owner);
  await writer.upload(first, crypto.randomUUID());
  const old = await writer.upload(second, crypto.randomUUID());
  await writer.upload(previous);
  const app = render(<App cloudClient={client} />);
  await screen.findByText("Lahore", {}, { timeout: 4000 });
  expect(localStorage.getItem(accountKey("dl-active"))).toBe(second.id);
  expect(await getProject(second.id)).toEqual(second);
  expect(await getProject(first.id)).toBeUndefined();
  expect(api.download).toHaveBeenCalledTimes(1);
  await writer.upload(
    { ...second, location: "Islamabad" },
    crypto.randomUUID(),
  );
  await writer.remove(old);
  fireEvent(window, new Event("focus"));
  await screen.findByText("Islamabad", {}, { timeout: 4000 });
  expect((await getProject(second.id))?.location).toBe("Islamabad");
  expect(
    [...files.keys()].some((key) =>
      key.includes("auto_import_v2_" + previous.id),
    ),
  ).toBe(true);
  expect(localStorage.getItem(accountKey("dl-active"))).toBe(second.id);
  expect(api.upload).toHaveBeenCalledTimes(5);
  app.unmount();
  const beforeLogout = { current: null as null | (() => Promise<boolean>) };
  render(<App cloudClient={client} beforeLogout={beforeLogout} />);
  await screen.findByText("Islamabad", {}, { timeout: 4000 });
  expect(api.download).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole("button", { name: "Projects" }));
  fireEvent.click(await screen.findByText("First drawing"));
  await screen.findByText("Karachi", {}, { timeout: 4000 });
  expect((await getProject(first.id))?.name).toBe(first.name);
  expect(await getProject(previous.id)).toEqual(previous);
  expect(api.upload).toHaveBeenCalledTimes(5);

  fireEvent.click(screen.getByRole("button", { name: /Project settings/ }));
  fireEvent.change(screen.getByLabelText("Region"), {
    target: { value: "UK" },
  });
  await act(async () => {
    expect(await beforeLogout.current!()).toBe(true);
  });
  expect(api.upload).toHaveBeenCalledTimes(6);
  const latest = (await writer.list()).items[0];
  expect(await writer.download(latest.key)).toMatchObject({
    id: first.id,
    regionalSettings: { region: "UK" },
  });
});
