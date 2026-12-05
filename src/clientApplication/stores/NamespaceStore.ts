import { NAMESPACE_ID_NONE, ROOM_ID_NONE } from "../../serverApplication/utils/constants";
import type { Namespace } from "../../types";

/**
 * Handles client data received from the server (e.g, namespaces, rooms, users).
 * IDs for selected room and namespace are stored and used to retrieve the most recent version of the objects 
 * from respective data structure.
 */
class InMemoryNamespaceStore {
    private namespaces: Map<number, Namespace>;                // <namespaceID, Namespace>
    private selectedNamespaceId: number;                       // The currently selected namespace ID
    private selectedRoomId: string;                            // The currently selected room ID
    private lastRead: Map<string, number>;                     // <roomID, message date> Date of the newest message of the room that the user has seen

    constructor() {
        this.namespaces = new Map();
        this.selectedNamespaceId = NAMESPACE_ID_NONE;        // This application only uses 3 multiplex namespaces (with IDs 0, 1, and 2).
        this.selectedRoomId = ROOM_ID_NONE;                  // Room IDs are long random strings (except for default rooms "0", "1", "2", and "3").
        this.lastRead = new Map();
    }

    getNamespaces(): Namespace[] {
        return Array.from(this.namespaces.values());
    }

    getNamespace(namespaceID: number): Namespace {
        const namespace = this.namespaces.get(namespaceID);
        if (namespace) {
            return namespace;
        }
        
        throw new Error(`Could not find namespace with id ${namespaceID}`);
    }

    saveNamespace(namespace: Namespace): void {
        this.namespaces.set(namespace.id, namespace);
    }

    getSelectedNamespace(): Namespace | undefined {
        return this.namespaces.get(this.selectedNamespaceId);
    }

    setSelectedNamespaceId(namespaceID: number): void {
        this.selectedNamespaceId = namespaceID;
    }

    getSelectedNamespaceId(): number {
        return this.selectedNamespaceId;
    }

    isSelectedNamespace(namespaceID: number): boolean {
        return namespaceID === this.selectedNamespaceId;
    }

    getSelectedRoomId(): string {
        return this.selectedRoomId;
    }

    setSelectedRoomId(roomID: string): void {
        this.selectedRoomId = roomID;
    }

    /**
     * The read marker of a room is a message date (server time, like the message dates themselves), not the time on this computer, so a wrong
     * clock on the client cannot make messages count as read or unread. A marker never moves back.
     */
    setLastRead(roomID: string, messageDate: number): void {
        this.lastRead.set(roomID, Math.max(this.lastRead.get(roomID) ?? 0, messageDate));
    }

    getLastRead(roomID: string): number | undefined {
        return this.lastRead.get(roomID);
    }

    reset(): void {
        this.namespaces.clear();
        this.selectedNamespaceId = NAMESPACE_ID_NONE;
        this.selectedRoomId = ROOM_ID_NONE;
        this.lastRead.clear();
    }
}

const namespaceStore = new InMemoryNamespaceStore();

export default namespaceStore;