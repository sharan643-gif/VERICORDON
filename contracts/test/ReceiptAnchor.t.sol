// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "../src/ReceiptAnchor.sol";

contract UnauthorizedAnchorer {
    function anchor(ReceiptAnchor target, bytes32 batchId, bytes32 root) external {
        target.anchorBatch(batchId, root, keccak256("org"), 1, 3, 3);
    }
}

contract ReceiptAnchorTest {
    ReceiptAnchor internal anchor;

    bytes32 internal constant L0 = keccak256("receipt-0");
    bytes32 internal constant L1 = keccak256("receipt-1");
    bytes32 internal constant L2 = keccak256("receipt-2");
    bytes32 internal constant BATCH_ID = keccak256("batch_001");
    bytes32 internal constant ORG_ID = keccak256("org_001");

    function setUp() public {
        anchor = new ReceiptAnchor();
    }

    function _root() internal view returns (bytes32, bytes32, bytes32) {
        bytes32 p01 = anchor.hashPair(L0, L1);
        bytes32 p22 = anchor.hashPair(L2, L2);
        bytes32 root = anchor.hashPair(p01, p22);
        return (root, p01, p22);
    }

    function testAnchorAndReadBatch() public {
        (bytes32 root,,) = _root();
        anchor.anchorBatch(BATCH_ID, root, ORG_ID, 10, 12, 3);
        require(anchor.hasAnchored(BATCH_ID), "batch must be anchored");
        ReceiptAnchor.Batch memory b = anchor.getBatch(BATCH_ID);
        require(b.merkleRoot == root, "root mismatch");
        require(b.orgId == ORG_ID, "org mismatch");
        require(b.fromSeq == 10 && b.toSeq == 12 && b.leafCount == 3, "sequence mismatch");
        require(b.submitter == address(this), "submitter mismatch");
        require(b.anchoredAt > 0, "timestamp missing");
    }

    function testVerifyInclusionForEveryLeaf() public {
        (bytes32 root, bytes32 p01, bytes32 p22) = _root();
        anchor.anchorBatch(BATCH_ID, root, ORG_ID, 1, 3, 3);

        bytes32[] memory proof0 = new bytes32[](2);
        proof0[0] = L1;
        proof0[1] = p22;
        require(anchor.verifyLeaf(BATCH_ID, L0, proof0), "leaf 0 proof should verify");

        bytes32[] memory proof1 = new bytes32[](2);
        proof1[0] = L0;
        proof1[1] = p22;
        require(anchor.verifyLeaf(BATCH_ID, L1, proof1), "leaf 1 proof should verify");

        bytes32[] memory proof2 = new bytes32[](2);
        proof2[0] = L2;
        proof2[1] = p01;
        require(anchor.verifyLeaf(BATCH_ID, L2, proof2), "leaf 2 proof should verify");
    }

    function testTamperedLeafFails() public {
        (bytes32 root,, bytes32 p22) = _root();
        anchor.anchorBatch(BATCH_ID, root, ORG_ID, 1, 3, 3);
        bytes32[] memory proof0 = new bytes32[](2);
        proof0[0] = L1;
        proof0[1] = p22;
        require(!anchor.verifyLeaf(BATCH_ID, keccak256("tampered-receipt"), proof0), "tampered leaf must fail");
    }

    function testWrongProofFails() public {
        (bytes32 root, bytes32 p01, bytes32 p22) = _root();
        anchor.anchorBatch(BATCH_ID, root, ORG_ID, 1, 3, 3);
        bytes32[] memory badProof = new bytes32[](2);
        badProof[0] = L1;
        badProof[1] = p01;
        require(!anchor.verifyLeaf(BATCH_ID, L0, badProof), "wrong proof must fail");
        require(!anchor.verifyLeaf(keccak256("unknown-batch"), L0, badProof), "unknown batch must fail");
    }

    function testDuplicateAnchorReverts() public {
        (bytes32 root,,) = _root();
        anchor.anchorBatch(BATCH_ID, root, ORG_ID, 1, 3, 3);
        (bool ok,) = address(anchor).call(
            abi.encodeCall(ReceiptAnchor.anchorBatch, (BATCH_ID, root, ORG_ID, 1, 3, 3))
        );
        require(!ok, "duplicate anchor must revert");
    }

    function testInvalidInputReverts() public {
        (bool okEmpty,) = address(anchor).call(
            abi.encodeCall(ReceiptAnchor.anchorBatch, (BATCH_ID, bytes32(0), ORG_ID, 1, 3, 3))
        );
        require(!okEmpty, "zero root must revert");
        (bool okSeq,) = address(anchor).call(
            abi.encodeCall(ReceiptAnchor.anchorBatch, (BATCH_ID, keccak256("root"), ORG_ID, 5, 3, 3))
        );
        require(!okSeq, "invalid sequence must revert");
    }

    function testUnauthorizedAnchorerReverts() public {
        UnauthorizedAnchorer caller = new UnauthorizedAnchorer();
        (bool ok,) = address(caller).call(abi.encodeCall(UnauthorizedAnchorer.anchor, (anchor, BATCH_ID, keccak256("root"))));
        require(!ok, "unauthorized anchorer must fail");
    }
}
