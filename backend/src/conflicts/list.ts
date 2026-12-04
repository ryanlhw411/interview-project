import type { Db } from '../db';
import { changedFields, type ComparedField, type RecordData } from '../records/types';

export interface ConflictView {
    conflictId: number;
    recordId: number; 
    uploadId: number;
    filename: string;
    existing: RecordData; 
    incoming: RecordData;
    changedFields: ComparedField[];
    existingVersion: number;
    currentVersion: number;
    createdAt: string;
}

export interface ConflictList {
    items: ConflictView[];
    total: number;
}

export interface DbRow {
    id: number;
    record_id: number;
    upload_id: number;
    filename: string; 
    existing_data: RecordData;
    incoming_data: RecordData;
    existing_version: number;
    current_version: number; 
    created_at: Date;
}

export async function listPendingConflicts(db: Db):
Promise<ConflictList> {
    const result = await db.query<DbRow>(
        `SELECT c.id, c.record_id, c.upload_id, u.filename, c.existing_data, c.incoming_data, c.existing_version, r.version AS current_version, c.created_at
        FROM conflicts c
        JOIN uploads u ON u.id = c.upload_id
        JOIN records r ON r.id = c.record_id
        WHERE c.status = 'pending'
        ORDER BY c.created_at, c.id`, 
    );

    const items = result.rows.map(toConflictView);
    return { items, total: items.length };
}

export function toConflictView(r: DbRow): ConflictView {
    return {
        conflictId: r.id,
        recordId: r.record_id,
        uploadId: r.upload_id,
        filename: r.filename, 
        existing: r.existing_data, 
        incoming: r.incoming_data, 
        changedFields: changedFields(r.existing_data, r.incoming_data), 
        existingVersion: r.existing_version, 
        currentVersion: r.current_version, 
        createdAt: r.created_at.toISOString(),
    };
}

