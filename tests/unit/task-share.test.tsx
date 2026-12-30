// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

// 29.11.2026: the panel sends through a server action when the sharer has
// a connected number or mailbox. The action is mocked; what it checks is
// tested in tests/unit/task-share-domain.test.ts.
const action = vi.hoisted(() => ({ shareTaskAction: vi.fn() }));
vi.mock("@/app/(product)/app/(authenticated)/tasks/[id]/actions", () => action);

import { TaskShare, type SharePerson } from "@/app/(product)/app/(authenticated)/tasks/[id]/TaskShare";
import { intlWrapper } from "../helpers/intl";

// "שיתוף" on a task (28.10.2026). With nothing connected, the two links
// open a draft in the person's own mail or WhatsApp, and the property under
// test is the links themselves: who they reach, and that the message
// carries the task, its link and the person's note. With a connected
// number or mailbox (29.11.2026), the buttons send from the app.

const TASK = {
  title: "מעקב פרויקט פניות",
  clientName: "Grantor",
  statusLabel: "פתוחה",
  dueDate: null,
  priorityLabel: null,
};
const URL = "https://ankora.example/app/tasks/t1";
const PEOPLE: SharePerson[] = [
  { id: "u1", name: "הדס לוי", email: "hadas@example.com", whatsappNumber: "052-123-4567" },
  { id: "u2", name: "נועה כהן", email: "noa@example.com", whatsappNumber: null },
];

function decoded(testId: string): string {
  return decodeURIComponent(screen.getByTestId(testId).getAttribute("href") ?? "");
}

// 30.12.2026 (failed on 18.12 and 29.12, the second test failing with the
// first): the first send showed its line while its transition was still
// pending, so the send buttons were still disabled and the second click
// did nothing. Its queued result stayed on the mock and the next test read
// it. The second click now waits for the buttons to be enabled, and the
// mock is reset after each test so one failure does not carry over.
afterEach(() => {
  cleanup();
  action.shareTaskAction.mockReset();
});

const SLOW = { timeout: 5000 };

describe("TaskShare", () => {
  it("opens WhatsApp and mail to the chosen colleague, with the task, its link and the note", () => {
    render(<TaskShare taskId="t1" task={TASK} url={URL} people={PEOPLE} defaultRecipientId="u1" onDone={vi.fn()} />, { wrapper: intlWrapper() });
    fireEvent.change(screen.getByPlaceholderText(/העברתי אלייך/), { target: { value: "העברתי אלייך" } });

    const wa = decoded("task-share-whatsapp");
    expect(wa.startsWith("https://wa.me/972521234567?text=")).toBe(true);
    for (const part of ["היי הדס,", "העברתי אלייך", TASK.title, "Grantor", URL]) expect(wa).toContain(part);

    const gmail = decoded("task-share-mail");
    expect(gmail.startsWith("https://mail.google.com/mail/?view=cm&fs=1&to=hadas@example.com&su=")).toBe(true);
    expect(gmail).toContain(URL);
    expect(gmail).toContain("העברתי אלייך");
    expect(screen.getByTestId("task-share-mail").getAttribute("target")).toBe("_blank");

  });

  it("says whose number is missing instead of linking to nobody", () => {
    render(<TaskShare taskId="t1" task={TASK} url={URL} people={PEOPLE} defaultRecipientId="u2" onDone={vi.fn()} />, { wrapper: intlWrapper() });

    expect(screen.queryByTestId("task-share-whatsapp")).toBeNull();
    expect(screen.getByTestId("task-share-no-whatsapp").textContent).toContain("נועה כהן");
    expect(decoded("task-share-mail")).toContain("to=noa@example.com&");
  });

  it("with no recipient, lets WhatsApp pick the contact", () => {
    render(<TaskShare taskId="t1" task={TASK} url={URL} people={PEOPLE} defaultRecipientId={null} onDone={vi.fn()} />, { wrapper: intlWrapper() });

    expect(decoded("task-share-whatsapp").startsWith("https://wa.me/?text=")).toBe(true);
    expect(decoded("task-share-mail")).toContain("&to=&su=");
    expect(screen.queryByTestId("task-share-mailto")).toBeNull();
  });

  // 31.10.2026: a click on "מייל" used to do nothing visible in a browser
  // with no mail app. Every action now says what happened.
  it("says what happened after the mail button is clicked", () => {
    render(<TaskShare taskId="t1" task={TASK} url={URL} people={PEOPLE} defaultRecipientId="u1" onDone={vi.fn()} />, { wrapper: intlWrapper() });
    expect(screen.queryByTestId("task-share-feedback")).toBeNull();

    expect(screen.queryByTestId("task-share-rtl-hint")).toBeNull();

    fireEvent.click(screen.getByTestId("task-share-mail"));
    expect(screen.getByTestId("task-share-feedback").textContent).toContain("Gmail");
    // Gmail takes no direction from the link, so the panel says how to
    // right-align the draft there (1.11.2026).
    expect(screen.getByTestId("task-share-rtl-hint").textContent).toContain("Right-to-left editing support");
  });

  // A browser signed in to a private Google account too would open the
  // draft there; authuser picks the sharer's work account.
  it("opens the draft in the sharer's own Google account", () => {
    render(
      <TaskShare
        taskId="t1"
        task={TASK}
        url={URL}
        people={PEOPLE}
        defaultRecipientId="u1"
        senderEmail="ariel@ankora.co.il"
        onDone={vi.fn()}
      />,
      { wrapper: intlWrapper() }
    );
    expect(
      decoded("task-share-mail").startsWith("https://mail.google.com/mail/?authuser=ariel@ankora.co.il&view=cm&fs=1&to=hadas@example.com&su=")
    ).toBe(true);
  });

  it("copies the whole message and confirms it", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<TaskShare taskId="t1" task={TASK} url={URL} people={PEOPLE} defaultRecipientId="u1" onDone={vi.fn()} />, { wrapper: intlWrapper() });

    fireEvent.click(screen.getByTestId("task-share-copy"));
    expect(await screen.findByText(/ההודעה הועתקה/)).toBeTruthy();
    const copied = writeText.mock.calls[0][0] as string;
    expect(copied).toContain(TASK.title);
    expect(copied).toContain(URL);
  });

  it("sends from the sharer's own number and mailbox when they are connected, and says to whom", async () => {
    action.shareTaskAction.mockResolvedValueOnce({ ok: true, channel: "whatsapp", to: "הדס לוי", from: null });
    const channels = { whatsapp: true, mailbox: "ariel@ankora.co.il" };
    render(<TaskShare taskId="t1" task={TASK} url={URL} people={PEOPLE} defaultRecipientId="u1" channels={channels} onDone={vi.fn()} />, { wrapper: intlWrapper() });

    expect(screen.queryByTestId("task-share-whatsapp")).toBeNull();
    expect(screen.queryByTestId("task-share-mail")).toBeNull();
    expect(screen.queryByTestId("task-share-connect")).toBeNull();
    fireEvent.change(screen.getByPlaceholderText(/העברתי אלייך/), { target: { value: "דחוף" } });
    fireEvent.click(screen.getByTestId("task-share-send-whatsapp"));
    await waitFor(() => expect(screen.getByTestId("task-share-sent").textContent).toContain("הדס לוי"), SLOW);
    expect(action.shareTaskAction).toHaveBeenCalledWith({ taskId: "t1", recipientId: "u1", channel: "whatsapp", note: "דחוף" });

    action.shareTaskAction.mockResolvedValueOnce({ ok: true, channel: "email", to: "הדס לוי", from: "ariel@ankora.co.il" });
    await waitFor(() => expect((screen.getByTestId("task-share-send-mail") as HTMLButtonElement).disabled).toBe(false), SLOW);
    fireEvent.click(screen.getByTestId("task-share-send-mail"));
    await waitFor(() => expect(screen.getByTestId("task-share-sent").textContent).toContain("ariel@ankora.co.il"), SLOW);
    // A mail sent from here is right to left: no Gmail alignment hint.
    expect(screen.queryByTestId("task-share-rtl-hint")).toBeNull();
  });

  it("shows the refusal in the domain's words", async () => {
    action.shareTaskAction.mockResolvedValueOnce({ ok: false, error: "המספר של הדס לוי לא נמצא בוואטסאפ. אפשר לשלוח במייל." });
    render(<TaskShare taskId="t1" task={TASK} url={URL} people={PEOPLE} defaultRecipientId="u1" channels={{ whatsapp: true, mailbox: null }} onDone={vi.fn()} />, { wrapper: intlWrapper() });
    fireEvent.click(screen.getByTestId("task-share-send-whatsapp"));
    await waitFor(() => expect(screen.getByTestId("task-share-error").textContent).toContain("לא נמצא בוואטסאפ"), SLOW);
  });

  it("without a connected mailbox, opens the Gmail draft and says what to connect", () => {
    render(<TaskShare taskId="t1" task={TASK} url={URL} people={PEOPLE} defaultRecipientId="u1" channels={{ whatsapp: true, mailbox: null }} onDone={vi.fn()} />, { wrapper: intlWrapper() });
    expect(screen.getByTestId("task-share-mail")).toBeTruthy();
    expect(screen.getByTestId("task-share-send-whatsapp")).toBeTruthy();
    expect(screen.getByTestId("task-share-connect").textContent).toContain("התיבות שלי");
  });

  it("with no recipient chosen, never sends: WhatsApp picks the contact", () => {
    render(<TaskShare taskId="t1" task={TASK} url={URL} people={PEOPLE} defaultRecipientId={null} channels={{ whatsapp: true, mailbox: "ariel@ankora.co.il" }} onDone={vi.fn()} />, { wrapper: intlWrapper() });
    expect(screen.queryByTestId("task-share-send-whatsapp")).toBeNull();
    expect(screen.queryByTestId("task-share-send-mail")).toBeNull();
    expect(decoded("task-share-whatsapp").startsWith("https://wa.me/?text=")).toBe(true);
  });
});
