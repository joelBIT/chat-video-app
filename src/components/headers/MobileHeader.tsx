import { useState, type ReactElement } from "react";
import { Tabs } from "..";

import "./MobileHeader.css";

const ACTIVE_TAB_KEY = "mobile-header-tab";

/**
 * The tab that was selected last. It is kept in sessionStorage (per browser tab), so it survives leaving the page (the profile page, say)
 * and a refresh, which both remove this component and its state. Storage can be unavailable; then the tab is only kept while mounted.
 */
function readStoredTab(): string {
    try {
        return sessionStorage.getItem(ACTIVE_TAB_KEY) ?? "";
    } catch {
        return "";
    }
}

function storeTab(tab: string): void {
    try {
        sessionStorage.setItem(ACTIVE_TAB_KEY, tab);
    } catch {
        // Not stored; see above
    }
}

/**
 * The options in the MobileHeader varies depending on if the DM namespace (private conversations) is selected or not.
 */
export function MobileHeader({isDmNamespace}: {isDmNamespace: boolean}): ReactElement {
    const commonTabTitles = ["Menu", "Rooms", "Members"];
    const conversationTabTitles = ["Menu", "Conversations"];
    const [storedTab, setStoredTab] = useState<string>(readStoredTab);

    // The two namespaces have different tabs ("Members" does not exist among the conversations). The remembered tab is kept as it is, so it
    // is back when the user returns to the namespace that has it, but only a tab that exists here counts as selected.
    const titles: string[] = isDmNamespace ? conversationTabTitles : commonTabTitles;
    const active: string = titles.includes(storedTab) ? storedTab : "";

    function setActive(tab: string): void {
        setStoredTab(tab);
        storeTab(tab);
    }

    /**
     * Set class on mobileHeader that corresponds to the selected menu option.
     */
    function selectedMenuOptions(activeTab: string): string {
        switch(activeTab) {
            case "Menu":
                return "show-menu";
            case "Rooms":
                return "show-rooms";
            case "Conversations":
                return "show-conversations";
            case "Members":
                return "show-members"
            default:
                return "";
        }
    }

    return (
        <section id="mobileHeader" className={selectedMenuOptions(active)}>
            <Tabs titles={titles} active={active} setActive={setActive} />
        </section>
    )
}