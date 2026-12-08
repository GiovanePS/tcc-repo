// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";

/// @title BridgedAsset
/// @notice Representação ERC-721 de ativos corporativos bloqueados no Hyperledger Fabric.
///         Somente a identidade da ponte (Hyperledger Cacti) altera o fornecimento
///         (mint/burn). O dono do token solicita a devolução colocando-o em custódia
///         (escrow) no próprio contrato; a ponte então queima o token e desbloqueia
///         o ativo original no Fabric.
contract BridgedAsset is ERC721, AccessControl {
    bytes32 public constant BRIDGE_ROLE = keccak256("BRIDGE_ROLE");

    struct Origin {
        string assetId; // id do ativo no Fabric
        bytes32 dataHash; // SHA-256 dos dados imutáveis do ativo no Fabric
        bytes32 lockRef; // txId do LockAsset no Fabric que originou este token
    }

    mapping(uint256 tokenId => Origin) private _origin;

    /// @notice Bloqueios do Fabric já convertidos em token (proteção contra replay).
    mapping(bytes32 lockRef => bool) public processedLocks;

    event Minted(uint256 indexed tokenId, string assetId, address indexed to, bytes32 lockRef);
    event ReturnRequested(uint256 indexed tokenId, string assetId, address indexed from, bytes32 lockRef);
    event Burned(uint256 indexed tokenId, string assetId, bytes32 lockRef);

    error LockAlreadyProcessed(bytes32 lockRef);
    error NotTokenOwner(uint256 tokenId, address caller);
    error NotInEscrow(uint256 tokenId);

    constructor(address admin, address bridge) ERC721("TCC Bridged Asset", "TBA") {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(BRIDGE_ROLE, bridge);
    }

    /// @notice Id determinístico do token a partir do id do ativo no Fabric.
    function tokenIdOf(string memory assetId) public pure returns (uint256) {
        return uint256(keccak256(bytes(assetId)));
    }

    /// @notice Cunha a representação de um ativo bloqueado no Fabric.
    function mint(address to, string calldata assetId, bytes32 dataHash, bytes32 lockRef)
        external
        onlyRole(BRIDGE_ROLE)
        returns (uint256 tokenId)
    {
        if (processedLocks[lockRef]) revert LockAlreadyProcessed(lockRef);
        processedLocks[lockRef] = true;

        tokenId = tokenIdOf(assetId);
        _origin[tokenId] = Origin(assetId, dataHash, lockRef);
        _mint(to, tokenId); // reverte se o token já existir (anti double-mint)
        emit Minted(tokenId, assetId, to, lockRef);
    }

    /// @notice Solicita a devolução do ativo ao Fabric, colocando o token em custódia.
    function requestReturn(uint256 tokenId) external {
        if (ownerOf(tokenId) != msg.sender) revert NotTokenOwner(tokenId, msg.sender);
        _transfer(msg.sender, address(this), tokenId);
        Origin storage o = _origin[tokenId];
        emit ReturnRequested(tokenId, o.assetId, msg.sender, o.lockRef);
    }

    /// @notice Queima um token em custódia, concluindo a devolução do lado Ethereum.
    function burn(uint256 tokenId) external onlyRole(BRIDGE_ROLE) {
        if (_ownerOf(tokenId) != address(this)) revert NotInEscrow(tokenId);
        Origin memory o = _origin[tokenId];
        delete _origin[tokenId];
        _burn(tokenId);
        emit Burned(tokenId, o.assetId, o.lockRef);
    }

    function origin(uint256 tokenId) external view returns (Origin memory) {
        _requireOwned(tokenId);
        return _origin[tokenId];
    }

    /// @notice Aponta para o registro de origem no Fabric e seu hash verificável.
    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        Origin storage o = _origin[tokenId];
        return string.concat("fabric:tccchannel/asset/", o.assetId, "#sha256=", _toHex(o.dataHash));
    }

    function supportsInterface(bytes4 interfaceId) public view override(ERC721, AccessControl) returns (bool) {
        return super.supportsInterface(interfaceId);
    }

    function _toHex(bytes32 data) private pure returns (string memory) {
        bytes16 digits = "0123456789abcdef";
        bytes memory out = new bytes(64);
        for (uint256 i = 0; i < 32; i++) {
            out[2 * i] = digits[uint8(data[i]) >> 4];
            out[2 * i + 1] = digits[uint8(data[i]) & 0x0f];
        }
        return string(out);
    }
}
