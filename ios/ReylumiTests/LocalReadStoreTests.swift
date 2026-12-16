import XCTest
import CryptoKit
import Security
@testable import Reylumi

final class LocalReadStoreTests: XCTestCase {
    func testContactWithdrawalRetainsColdStaffRowsWhileFencingLateWritesAndPreservingOwnerAndOtherScope() async throws {
        let origin = URL(string: "https://reylumi.com")!, directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let service = "reylumi.tests.contact-redaction." + UUID().uuidString, generation = UUID().uuidString
        defer { try? FileManager.default.removeItem(at: directory) }
        let staff = try XCTUnwrap(ReylumiLocalSession.verified(AppLocalTestFixture.context(generation: generation, kind: "staff"), generation: generation))
        let other = try XCTUnwrap(ReylumiLocalSession.verified(AppLocalTestFixture.context(generation: generation, scope: "v3:" + String(repeating: "b", count: 64), kind: "staff", workspace: "other-workspace"), generation: generation))
        let owner = try XCTUnwrap(ReylumiLocalSession.verified(AppLocalTestFixture.context(generation: generation, scope: "v3:" + String(repeating: "c", count: 64)), generation: generation))
        let store = ReylumiLocalReadStore(origin: origin, directory: directory, service: service)
        await store.accept(staff); await store.accept(other); await store.accept(owner)
        let raw = Data(#"{"etag":"full","data":{"customerName":"Mai","customerPhone":"4145550182","customerContactVisible":true,"serviceName":"Manicure","total":45}}"#.utf8)
        let late = Data(#"{"data":{"customerName":"Wrong late replacement","customerPhone":"late-contact","total":0}}"#.utf8)
        await store.put("owner.bookings:fixture", payload: raw, session: owner)
        for key in ["staff.schedule:fixture", "staff.my-work:fixture"] {
            await store.put(key, payload: raw, session: staff); await store.put(key, payload: raw, session: other)
            // The former privacy operation was whole-row deletion. Prove why
            // that cannot preserve schedules/pay for a cold offline launch.
            await store.remove(key, session: staff)
            let deleted = await store.get(key, session: staff); XCTAssertNil(deleted)
            await store.put(key, payload: raw, session: staff)
            let old = await store.beginRead(key, scope: staff.scope), unrelated = await store.beginRead(key, scope: other.scope)
            await store.redactStaffContacts(key, generation: generation, scope: staff.scope)
            let validOld = await store.permitsRead(old, key: key, scope: staff.scope)
            let validOther = await store.permitsRead(unrelated, key: key, scope: other.scope)
            XCTAssertFalse(validOld); XCTAssertTrue(validOther)
            await store.put(key, payload: late, session: staff, permit: old)
            let kept = await store.get(key, session: staff)
            let root = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(kept)) as? [String: Any])
            let data = try XCTUnwrap(root["data"] as? [String: Any])
            XCTAssertEqual(data["customerName"] as? String, "Mai"); XCTAssertEqual(data["serviceName"] as? String, "Manicure")
            XCTAssertEqual(data["total"] as? Int, 45); XCTAssertTrue(data["customerPhone"] is NSNull)
            XCTAssertEqual(root["etag"] as? String, "")
            let writes = await store.successfulSaves
            await store.redactStaffContacts(key, generation: generation, scope: staff.scope)
            let repeatedWrites = await store.successfulSaves; XCTAssertEqual(repeatedWrites, writes, "Already-safe durable rows require no full-cache rewrite")
            await store.finishRead(old); await store.finishRead(unrelated)
        }
        let cold = ReylumiLocalReadStore(origin: origin, directory: directory, service: service)
        for key in ["staff.schedule:fixture", "staff.my-work:fixture"] {
            let persisted = await cold.get(key, session: staff), otherRow = await cold.get(key, session: other)
            XCTAssertNotNil(persisted); XCTAssertNotNil(otherRow)
            XCTAssertEqual(persisted, otherRow, "Another Staff scope's unchanged sanitized row remains available")
        }
        let pendingKey = "staff.schedule:coalescing", permit = await store.beginRead("staff.schedule:coalescing", scope: staff.scope)
        let put = Task { await store.put(pendingKey, payload: raw, session: staff, permit: permit) }
        var entered = false
        for _ in 0..<100 {
            if await store.get(pendingKey, session: staff) != nil { entered = true; break }
            await Task.yield()
        }
        XCTAssertTrue(entered, "Exercise an already-entered put, including its coalesced persistence boundary")
        await store.redactStaffContacts(pendingKey, generation: generation, scope: staff.scope)
        await put.value
        let afterCoalescing = ReylumiLocalReadStore(origin: origin, directory: directory, service: service)
        let durable = await afterCoalescing.get(pendingKey, session: staff)
        XCTAssertNotNil(durable, "Redaction must flush the retained safe row before ACK, even if it cancels a pending save")
        let stillValid = await store.permitsRead(permit, key: pendingKey, scope: staff.scope); XCTAssertFalse(stillValid)
        await store.finishRead(permit)
        await store.redactStaffContacts("owner.bookings:fixture", generation: generation, scope: owner.scope)
        let ownerRow = await store.get("owner.bookings:fixture", session: owner); XCTAssertEqual(ownerRow, raw)
        await store.clear()
    }
    func testLegacySealedContactRowsAreScrubbedBeforeFirstColdReadAndRewrittenWithoutChangingOwnerData() async throws {
        let origin = URL(string: "https://reylumi.com")!, directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let service = "reylumi.tests.legacy-privacy." + UUID().uuidString, generation = UUID().uuidString
        let staff = try XCTUnwrap(ReylumiLocalSession.verified(AppLocalTestFixture.context(generation: generation, kind: "staff"), generation: generation))
        let owner = try XCTUnwrap(ReylumiLocalSession.verified(AppLocalTestFixture.context(generation: generation, scope: "v3:" + String(repeating: "b", count: 64)), generation: generation))
        let payload = Data(#"{"etag":"legacy-full-etag","data":{"customerName":"Mai","customerPhone":"4145550182","customerContactVisible":true,"total":45,"publicNotes":"Keep note"}}"#.utf8)
        struct LegacyState: Encodable { let version = 2; let sessions: [ReylumiLocalSession]; let rows: [ReylumiLocalReadStore.Row] }
        let rows = ["staff.schedule:old", "staff.my-work:old"].map { ReylumiLocalReadStore.Row(key: $0, sessionKey: staff.key, revision: staff.grantRevision, payload: payload, receivedAt: Date()) }
            + [ReylumiLocalReadStore.Row(key: "owner.bookings:old", sessionKey: owner.key, revision: owner.grantRevision, payload: payload, receivedAt: Date())]
        let key = SymmetricKey(size: .bits256)
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: origin.absoluteString]
        var item = query; item[kSecValueData as String] = key.withUnsafeBytes { Data($0) }; item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        XCTAssertEqual(SecItemAdd(item as CFDictionary, nil), errSecSuccess)
        defer { SecItemDelete(query as CFDictionary); try? FileManager.default.removeItem(at: directory) }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let file = directory.appendingPathComponent(SHA256.hash(data: Data(origin.absoluteString.utf8)).map { String(format: "%02x", $0) }.joined() + ".sealed")
        let old = try JSONEncoder().encode(LegacyState(sessions: [staff, owner], rows: rows))
        try AES.GCM.seal(old, using: key).combined!.write(to: file)
        let cold = ReylumiLocalReadStore(origin: origin, directory: directory, service: service)
        for name in ["staff.schedule:old", "staff.my-work:old"] {
            let read = await cold.get(name, session: staff)
            let root = try XCTUnwrap(try JSONSerialization.jsonObject(with: XCTUnwrap(read)) as? [String: Any])
            XCTAssertEqual(root["etag"] as? String, "")
            let data = try XCTUnwrap(root["data"] as? [String: Any]); XCTAssertTrue(data["customerPhone"] is NSNull)
            XCTAssertEqual(data["customerName"] as? String, "Mai"); XCTAssertEqual(data["total"] as? Int, 45)
        }
        let unchanged = await cold.get("owner.bookings:old", session: owner); XCTAssertEqual(unchanged, payload)
        let rewritten = try AES.GCM.open(AES.GCM.SealedBox(combined: Data(contentsOf: file)), using: key)
        XCTAssertNotEqual(rewritten, old, "Sanitizing only the returned DTO would leave old contacts on disk")
        let state = try XCTUnwrap(JSONSerialization.jsonObject(with: rewritten) as? [String: Any])
        let saved = try XCTUnwrap(state["rows"] as? [[String: Any]])
        for row in saved where (row["key"] as? String)?.hasPrefix("staff.") == true {
            let bytes = try XCTUnwrap(Data(base64Encoded: try XCTUnwrap(row["payload"] as? String)))
            XCTAssertNil(bytes.range(of: Data("4145550182".utf8)))
        }
        let writes = await cold.successfulSaves; XCTAssertEqual(writes, 1)
    }
    func testStaffContactSnapshotsDropContactsAndPreserveNamesNotesMoneyAndOtherRoles() throws {
        let raw = Data(#"{"etag":"old-contact-full-hash","data":{"customerName":"Mai","customerPhone":"4145550182","customerContactVisible":true,"customer":{"name":"Mai","phone":"4145550182","email":"mai@example.com"},"staff":{"phone":"staff-own-phone"},"publicNotes":"Call 4145550182","total":45}}"#.utf8)
        for resource in ["staff.schedule:abc", "staff.my-work:abc"] {
            let safe = try XCTUnwrap(ReylumiLocalReadStore.staffContactSafePayload(raw, key: resource))
            let root = try XCTUnwrap(JSONSerialization.jsonObject(with: safe) as? [String: Any])
            let data = try XCTUnwrap(root["data"] as? [String: Any])
            XCTAssertEqual(root["etag"] as? String, "")
            XCTAssertTrue(data["customerPhone"] is NSNull)
            XCTAssertEqual(data["customerName"] as? String, "Mai")
            XCTAssertEqual(data["customerContactVisible"] as? Bool, false)
            XCTAssertEqual(data["publicNotes"] as? String, "Call 4145550182")
            XCTAssertEqual(data["total"] as? Int, 45)
            XCTAssertTrue((data["customer"] as? [String: Any])?["email"] is NSNull)
            XCTAssertEqual((data["staff"] as? [String: Any])?["phone"] as? String, "staff-own-phone")
        }
        XCTAssertEqual(ReylumiLocalReadStore.staffContactSafePayload(raw, key: "owner.bookings:abc"), raw)
        XCTAssertNil(ReylumiLocalReadStore.staffContactSafePayload(Data("bad".utf8), key: "staff.schedule:abc"))
    }
    func testResourceRemovalAtomicallyFencesBothWriteOrdersAndPreservesOtherKeysAndScopes() async throws {
        let origin = URL(string: "https://reylumi.com")!, directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString), generation = UUID().uuidString
        defer { try? FileManager.default.removeItem(at: directory) }
        let store = ReylumiLocalReadStore(origin: origin, directory: directory, service: "reylumi.tests.resource-fence." + UUID().uuidString)
        let a = try XCTUnwrap(ReylumiLocalSession.verified(AppLocalTestFixture.context(generation: generation), generation: generation))
        let b = try XCTUnwrap(ReylumiLocalSession.verified(AppLocalTestFixture.context(generation: generation, scope: "v3:" + String(repeating: "b", count: 64), workspace: "second-workspace"), generation: generation))
        await store.accept(a); await store.accept(b)
        let old = await store.beginRead("today", scope: a.scope), otherKey = await store.beginRead("book", scope: a.scope), otherScope = await store.beginRead("today", scope: b.scope)
        let payload = Data("{\"fixture\":true}".utf8)
        // Removal wins when the old put is still queued or networking.
        await store.remove("today", session: a)
        await store.put("today", payload: payload, session: a, permit: old)
        let withdrawn = await store.get("today", session: a), oldValid = await store.permitsRead(old, key: "today", scope: a.scope)
        XCTAssertNil(withdrawn); XCTAssertFalse(oldValid)
        await store.put("book", payload: payload, session: a, permit: otherKey)
        await store.put("today", payload: payload, session: b, permit: otherScope)
        let retainedKey = await store.get("book", session: a), retainedScope = await store.get("today", session: b)
        XCTAssertEqual(retainedKey, payload); XCTAssertEqual(retainedScope, payload)
        // A genuinely new request after withdrawal can store its fresh result.
        let fresh = await store.beginRead("today", scope: a.scope)
        await store.put("today", payload: payload, session: a, permit: fresh)
        let refreshed = await store.get("today", session: a); XCTAssertEqual(refreshed, payload)
        // Removal also wins when the old put completed first.
        await store.remove("today", session: a)
        let removedAgain = await store.get("today", session: a); XCTAssertNil(removedAgain)
        for permit in [old, otherKey, otherScope, fresh] { await store.finishRead(permit) }
        let released = await store.permitsRead(otherKey, key: "book", scope: a.scope); XCTAssertFalse(released)
        await store.clear()
    }

    func testScopeRevocationPermissionReplacementAndClearInvalidateTheirPendingPermits() async throws {
        let origin = URL(string: "https://reylumi.com")!, directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString), generation = UUID().uuidString
        defer { try? FileManager.default.removeItem(at: directory) }
        let store = ReylumiLocalReadStore(origin: origin, directory: directory, service: "reylumi.tests.scope-fence." + UUID().uuidString)
        let a = try XCTUnwrap(ReylumiLocalSession.verified(AppLocalTestFixture.context(generation: generation), generation: generation))
        let b = try XCTUnwrap(ReylumiLocalSession.verified(AppLocalTestFixture.context(generation: generation, scope: "v3:" + String(repeating: "b", count: 64), workspace: "second-workspace"), generation: generation))
        await store.accept(a); await store.accept(b)
        let revoked = await store.beginRead("today", scope: a.scope), unrelated = await store.beginRead("today", scope: b.scope)
        await store.revoke(scope: a.scope)
        let revokedValid = await store.permitsRead(revoked, key: "today", scope: a.scope), unrelatedValid = await store.permitsRead(unrelated, key: "today", scope: b.scope)
        XCTAssertFalse(revokedValid); XCTAssertTrue(unrelatedValid)
        await store.accept(a)
        let oldRevision = await store.beginRead("today", scope: a.scope)
        let replacement = try XCTUnwrap(ReylumiLocalSession.verified(AppLocalTestFixture.context(generation: generation, scope: "v3:" + String(repeating: "c", count: 64), revision: "permission-b"), generation: generation))
        await store.accept(replacement)
        let oldRevisionValid = await store.permitsRead(oldRevision, key: "today", scope: a.scope), stillUnrelated = await store.permitsRead(unrelated, key: "today", scope: b.scope)
        XCTAssertFalse(oldRevisionValid); XCTAssertTrue(stillUnrelated)
        await store.clear()
        let cleared = await store.permitsRead(unrelated, key: "today", scope: b.scope); XCTAssertFalse(cleared)
    }

    func testNeutralHomeAdmitsAccountLeasesWithoutGrantingAnotherRoleOrDeviceAuthority() throws {
        let generation = UUID().uuidString
        for kind in ["owner", "staff", "customer"] {
            let session = try XCTUnwrap(ReylumiLocalSession.verified(AppLocalTestFixture.context(generation: generation, kind: kind), generation: generation))
            XCTAssertTrue(session.compatible(path: "/"))
            XCTAssertEqual(session.compatible(path: "/pos"), kind == "owner")
            XCTAssertEqual(session.compatible(path: "/staff/my-work"), kind == "staff")
        }
        let portable = try XCTUnwrap(ReylumiLocalSession.verified(AppLocalTestFixture.portableContext(generation: generation), generation: generation))
        XCTAssertFalse(portable.compatible(path: "/"))
    }
    func testConcurrentSnapshotsShareOneDurableCommitAndIdenticalLeaseDoesNotRewriteIt() async throws {
        let origin = URL(string: "https://reylumi.com")!, directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let service = "reylumi.tests.batched-reads." + UUID().uuidString, generation = UUID().uuidString
        let lease = try XCTUnwrap(ReylumiLocalSession.verified(AppLocalTestFixture.context(generation: generation), generation: generation))
        let store = ReylumiLocalReadStore(origin: origin, directory: directory, service: service)
        await store.accept(lease)
        let initialWrites = await store.successfulSaves; XCTAssertEqual(initialWrites, 1)
        await store.accept(lease)
        let duplicateWrites = await store.successfulSaves; XCTAssertEqual(duplicateWrites, initialWrites)
        let a = Data("{\"staff\":[{\"name\":\"Mai\"}]}".utf8), b = Data("{\"services\":[{\"name\":\"Manicure\"}]}".utf8)
        async let first: Void = store.put("roster", payload: a, session: lease)
        async let second: Void = store.put("services", payload: b, session: lease)
        _ = await (first, second)
        let writes = await store.successfulSaves; XCTAssertEqual(writes, initialWrites + 1)
        let cold = ReylumiLocalReadStore(origin: origin, directory: directory, service: service)
        let restoredA = await cold.get("roster", session: lease), restoredB = await cold.get("services", session: lease)
        XCTAssertEqual(restoredA, a); XCTAssertEqual(restoredB, b, "Both awaited reads must be durable before either caller finishes")
        await store.put("services", payload: b, session: lease)
        let identicalWrites = await store.successfulSaves; XCTAssertEqual(identicalWrites, writes)
        await store.clear()
    }
    func testClearDuringBatchedCommitCannotResurrectPrivateData() async throws {
        let origin = URL(string: "https://reylumi.com")!, directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let service = "reylumi.tests.batch-clear." + UUID().uuidString, generation = UUID().uuidString
        let lease = try XCTUnwrap(ReylumiLocalSession.verified(AppLocalTestFixture.context(generation: generation), generation: generation))
        let store = ReylumiLocalReadStore(origin: origin, directory: directory, service: service)
        await store.accept(lease)
        let pending = Task { await store.put("roster", payload: Data("{\"staff\":[]}".utf8), session: lease) }
        for _ in 0..<100 { if await store.get("roster", session: lease) != nil { break }; try await Task.sleep(nanoseconds: 100_000) }
        await store.clear(); await pending.value
        try await Task.sleep(nanoseconds: 40_000_000)
        let cold = ReylumiLocalReadStore(origin: origin, directory: directory, service: service)
        let restored = await cold.session(generation: generation); XCTAssertNil(restored)
        let bytes = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
        XCTAssertTrue(bytes.isEmpty)
    }
    func testBareCustomerDisplaySelectsDeviceLeaseWithoutBorrowingOwnerOrPublicTokenAuthority() async throws {
        let generation = UUID().uuidString, directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let store = ReylumiLocalReadStore(origin: URL(string: "https://reylumi.com")!, directory: directory, service: "reylumi.tests.display." + UUID().uuidString)
        let portable = try XCTUnwrap(ReylumiLocalSession.verified(AppLocalTestFixture.portableContext(generation: generation), generation: generation))
        let owner = try XCTUnwrap(ReylumiLocalSession.verified(AppLocalTestFixture.context(generation: generation), generation: generation))
        await store.accept(portable); await store.accept(owner)
        let display = await store.session(generation: generation, path: "/pos/customer-display")
        XCTAssertEqual(display?.scope, portable.scope); XCTAssertEqual(display?.authority, "portable")
        XCTAssertFalse(portable.compatible(path: "/pos/customer-display?token=public-display-capability"))
        XCTAssertFalse(portable.compatible(path: "/pos/customer-display/setup"))
        await store.revoke(scope: nil, authority: "portable")
        let locked = await store.session(generation: generation, path: "/pos/customer-display"); XCTAssertNil(locked)
        await store.clear(); try? FileManager.default.removeItem(at: directory)
    }
    func testPortableAuthorityIsExactDeviceScopeAndCannotImpersonateAnAccountLease() throws {
        let generation = UUID().uuidString, object = AppLocalTestFixture.portableContext(generation: generation)
        let session = try XCTUnwrap(ReylumiLocalSession.verified(object, generation: generation))
        XCTAssertTrue(session.permitsPrivateReads)
        XCTAssertEqual((session.object["grant"] as? [String: Any])?["localCommands"] as? Bool, false, "A display cache must not enable the separate offline command flag")
        for field in ["scope", "salonId", "workspaceId", "permissionRevision", "authenticated"] {
            var invalid = object, context = object["context"] as! [String: Any]
            context[field] = field == "authenticated" ? true : "wrong"; invalid["context"] = context
            XCTAssertNil(ReylumiLocalSession.verified(invalid, generation: generation), field)
        }
        var account = object, grant = object["grant"] as! [String: Any]
        grant["kind"] = "owner"; account["grant"] = grant
        XCTAssertNil(ReylumiLocalSession.verified(account, generation: generation))
    }
    func testPairedDisplayCapabilityCanOnlyPersistInExactEncryptedPortableWorkspace() async throws {
        let generation = UUID().uuidString, object = AppLocalTestFixture.portableContext(generation: generation), directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let session = try XCTUnwrap(ReylumiLocalSession.verified(object, generation: generation))
        let store = ReylumiLocalReadStore(origin: URL(string: "https://reylumi.com")!, directory: directory, service: "reylumi.tests.portable." + UUID().uuidString)
        await store.accept(session)
        let envelope: [String: Any] = ["schemaVersion": 1, "status": 200, "scope": session.scope, "data": ["liveDraft": ["salon_id": "00000000-0000-4000-8000-000000000002", "token": String(repeating: "a", count: 32), "total": 44.25]]]
        let payload = try JSONSerialization.data(withJSONObject: envelope)
        XCTAssertFalse(ReylumiLocalReadStore.isSafeJSON(envelope))
        await store.put("workspace", payload: payload, session: session, resourceName: "portable.workspace")
        let restored = await store.get("workspace", session: session); XCTAssertEqual(restored, payload)
        await store.put("wrong-resource", payload: payload, session: session, resourceName: "owner.workspace")
        let denied = await store.get("wrong-resource", session: session); XCTAssertNil(denied)
        for field in ["salon_id", "access_token"] {
            var changed = envelope, data = changed["data"] as! [String: Any], draft = data["liveDraft"] as! [String: Any]
            draft[field] = "wrong"; data["liveDraft"] = draft; changed["data"] = data
            await store.put(field, payload: try JSONSerialization.data(withJSONObject: changed), session: session, resourceName: "portable.workspace")
            let rejected = await store.get(field, session: session); XCTAssertNil(rejected)
        }
        await store.clear(); try? FileManager.default.removeItem(at: directory)
    }
    func testEncryptedColdReadIsGrantScopeRevisionGenerationAndExpiryBound() async throws {
        let origin = URL(string: "https://reylumi.com")!, directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let service = "com.reylumi.tests.local-reads." + UUID().uuidString
        let generation = UUID().uuidString, now = Date()
        let session = try XCTUnwrap(ReylumiLocalSession.verified(AppLocalTestFixture.context(generation: generation, now: now), generation: generation, now: now))
        let store = ReylumiLocalReadStore(origin: origin, directory: directory, service: service)
        await store.accept(session)
        let data = try JSONSerialization.data(withJSONObject: ["staff": [["name": "Private fixture roster"]]])
        await store.put("roster", payload: data, session: session)
        let cold = ReylumiLocalReadStore(origin: origin, directory: directory, service: service)
        let saved = await cold.get("roster", session: session); XCTAssertEqual(saved, data)
        let file = try XCTUnwrap(FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil).first)
        XCTAssertNil(try Data(contentsOf: file).range(of: Data("Private fixture roster".utf8)))
        let wrongGeneration = await cold.session(generation: UUID().uuidString); XCTAssertNil(wrongGeneration)
        let expired = await cold.get("roster", session: session, now: now.addingTimeInterval(3601)); XCTAssertNil(expired)
        let replacement = try XCTUnwrap(ReylumiLocalSession.verified(AppLocalTestFixture.context(generation: generation, revision: "revision-b"), generation: generation))
        await cold.accept(replacement)
        let old = await cold.get("roster", session: session), new = await cold.get("roster", session: replacement)
        XCTAssertNil(old); XCTAssertNil(new)
        await cold.clear(); try? FileManager.default.removeItem(at: directory)
    }
    func testNoCredentialOrCommandPayloadCanEnterReadCache() async throws {
        for value in [["passcode": "1234"], ["staff": ["sealed_passcode": "private"]], ["access_token": "secret"], ["nested": ["__proto__": "unsafe"]]] as [[String: Any]] {
            XCTAssertFalse(ReylumiLocalReadStore.isSafeJSON(value))
        }
        XCTAssertTrue(ReylumiLocalReadStore.isSafeJSON(["staff": [["displayName": "Mai", "status": "working"]]]))
        var object = AppLocalTestFixture.context(generation: "device-generation-12345678")
        var grant = try XCTUnwrap(object["grant"] as? [String: Any]); grant["expiresAt"] = Date().addingTimeInterval(2 * 86400).timeIntervalSince1970 * 1000; object["grant"] = grant
        XCTAssertNil(ReylumiLocalSession.verified(object, generation: "device-generation-12345678"))
    }
    func testSameViewerLeasesCoexistWithoutRenewingStaffExpiryAndRevocationIsScoped() async throws {
        let origin = URL(string: "https://reylumi.com")!, directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let generation = UUID().uuidString, now = Date(), staffScope = "v3:" + String(repeating: "b", count: 64)
        let store = ReylumiLocalReadStore(origin: origin, directory: directory, service: "reylumi.tests.multiscope." + UUID().uuidString)
        let owner = try XCTUnwrap(ReylumiLocalSession.verified(AppLocalTestFixture.context(generation: generation, now: now), generation: generation))
        let staff = try XCTUnwrap(ReylumiLocalSession.verified(AppLocalTestFixture.context(generation: generation, scope: staffScope, revision: "staff-binding-a", now: now, kind: "staff", primaryScope: owner.scope), generation: generation))
        await store.accept(owner); await store.accept(staff)
        let payload = Data("{\"data\":{\"amount\":44.25}}".utf8)
        await store.put("staff-pay", payload: payload, session: staff)
        var marketObject = AppLocalTestFixture.context(generation: generation, now: now, kind: "customer")
        var marketGrant = try XCTUnwrap(marketObject["grant"] as? [String: Any]); marketGrant["expiresAt"] = now.addingTimeInterval(7200).timeIntervalSince1970 * 1000; marketObject["grant"] = marketGrant
        let market = try XCTUnwrap(ReylumiLocalSession.verified(marketObject, generation: generation))
        await store.accept(market)
        let retained = await store.session(generation: generation, path: "/staff/my-work")
        XCTAssertEqual(retained?.scope, staff.scope); XCTAssertEqual(retained?.expiresAt, staff.expiresAt)
        let pay = await store.get("staff-pay", session: staff); XCTAssertEqual(pay, payload)
        let expired = await store.session(generation: generation, path: "/staff/my-work", now: now.addingTimeInterval(3601)); XCTAssertNil(expired)
        await store.revoke(scope: nil, authority: "staff")
        let denied = await store.session(generation: generation, scope: staffScope)
        let other = await store.session(generation: generation, scope: owner.scope, authority: "owner")
        XCTAssertNil(denied); XCTAssertNotNil(other)
        await store.clear(); try? FileManager.default.removeItem(at: directory)
    }
    func testPermissionRevisionOnlyReplacesRelatedScopeAndDifferentViewerClearsAll() async throws {
        let origin = URL(string: "https://reylumi.com")!, directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString), generation = UUID().uuidString
        let store = ReylumiLocalReadStore(origin: origin, directory: directory, service: "reylumi.tests.authority." + UUID().uuidString)
        let a = try XCTUnwrap(ReylumiLocalSession.verified(AppLocalTestFixture.context(generation: generation), generation: generation))
        let b = try XCTUnwrap(ReylumiLocalSession.verified(AppLocalTestFixture.context(generation: generation, scope: "v3:" + String(repeating: "b", count: 64), workspace: "second-workspace"), generation: generation))
        await store.accept(a); await store.accept(b)
        let replacement = try XCTUnwrap(ReylumiLocalSession.verified(AppLocalTestFixture.context(generation: generation, scope: "v3:" + String(repeating: "c", count: 64), revision: "permission-b"), generation: generation))
        await store.accept(replacement)
        let old = await store.session(generation: generation, scope: a.scope), unrelated = await store.session(generation: generation, scope: b.scope)
        XCTAssertNil(old); XCTAssertNotNil(unrelated)
        let next = try XCTUnwrap(ReylumiLocalSession.verified(AppLocalTestFixture.context(generation: generation, viewer: "00000000-0000-4000-8000-000000000009"), generation: generation))
        await store.accept(next)
        let removed = await store.session(generation: generation, scope: b.scope); XCTAssertNil(removed)
        await store.clear(); try? FileManager.default.removeItem(at: directory)
    }
}
