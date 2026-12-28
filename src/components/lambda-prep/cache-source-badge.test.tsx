import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CacheSourceBadge } from "./cache-source-badge";

describe("CacheSourceBadge", () => {
  it("shows Centralized (never Google Drive) for origin misses and opens the edge city popup", () => {
    render(<CacheSourceBadge source="miss" edgeColo="DEL" />);
    const badge = screen.getByTestId("pdf-cache-badge");
    expect(badge.textContent).toBe("Centralized");
    expect(badge.textContent).not.toContain("Google Drive");

    fireEvent.click(badge);
    const popover = screen.getByTestId("pdf-cache-popover");
    expect(popover.getAttribute("data-edge-colo")).toBe("DEL");
    expect(popover.textContent).not.toContain("Google Drive");
    expect(popover.textContent).toContain("Centralized");
    expect(screen.getByTestId("pdf-edge-location").textContent).toContain("New Delhi (DEL)");
  });

  it("displays Edge Cache - <IATA> badge and Cached in <City> (IATA) popup when served from Edge Cache", () => {
    render(<CacheSourceBadge source="hit" edgeColo="BOM" />);
    const badge = screen.getByTestId("pdf-cache-badge");
    expect(badge.textContent).toBe("Edge Cache - BOM");
    fireEvent.click(badge);
    expect(screen.getByTestId("pdf-edge-location").textContent).toBe("Cached in Mumbai (BOM)");
    expect(screen.getByTestId("pdf-cache-popover").textContent).toContain("Edge Cache");
  });

  it("shows Last cached via <City> on Offline Cache hits and omits code/banner when colo is missing", () => {
    const { rerender } = render(<CacheSourceBadge source="browser" edgeColo="SIN" />);
    expect(screen.getByTestId("pdf-cache-badge").textContent).toBe("Offline Cache");
    fireEvent.click(screen.getByTestId("pdf-cache-badge"));
    expect(screen.getByTestId("pdf-edge-location").textContent).toBe("Last cached via Singapore (SIN)");

    rerender(<CacheSourceBadge source="hit" edgeColo={null} />);
    expect(screen.getByTestId("pdf-cache-badge").textContent).toBe("Edge Cache");
    expect(screen.queryByTestId("pdf-edge-location")).toBeNull();
  });
});
