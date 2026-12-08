import { expect } from "chai";
import { network } from "hardhat";

const { ethers } = await network.create();

const DATA_HASH = "0x" + "ab".repeat(32);
const LOCK_A = "0x" + "01".repeat(32);
const LOCK_B = "0x" + "02".repeat(32);

async function deploy() {
  const [admin, bridge, alice, bob] = await ethers.getSigners();
  const token = await ethers.deployContract("BridgedAsset", [admin.address, bridge.address]);
  const tokenId = await token.tokenIdOf("asset1");
  return { token, tokenId, admin, bridge, alice, bob };
}

describe("BridgedAsset", function () {
  it("cunha a representação para o destinatário indicado pela ponte", async function () {
    const { token, tokenId, bridge, alice } = await deploy();
    await expect(token.connect(bridge).mint(alice.address, "asset1", DATA_HASH, LOCK_A))
      .to.emit(token, "Minted")
      .withArgs(tokenId, "asset1", alice.address, LOCK_A);
    expect(await token.ownerOf(tokenId)).to.equal(alice.address);
    expect(await token.tokenURI(tokenId)).to.equal("fabric:tccchannel/asset/asset1#sha256=" + "ab".repeat(32));
  });

  it("só a ponte altera o fornecimento (mint/burn)", async function () {
    const { token, tokenId, admin, bridge, alice } = await deploy();
    const role = await token.BRIDGE_ROLE();
    await expect(token.connect(alice).mint(alice.address, "asset1", DATA_HASH, LOCK_A))
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount")
      .withArgs(alice.address, role);
    // Nem o administrador cunha: os papéis são separados.
    await expect(token.connect(admin).mint(alice.address, "asset1", DATA_HASH, LOCK_A))
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount");

    await token.connect(bridge).mint(alice.address, "asset1", DATA_HASH, LOCK_A);
    await token.connect(alice).requestReturn(tokenId);
    await expect(token.connect(alice).burn(tokenId))
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount");
  });

  it("recusa cunhar duas vezes o mesmo ativo ou o mesmo bloqueio", async function () {
    const { token, bridge, alice } = await deploy();
    await token.connect(bridge).mint(alice.address, "asset1", DATA_HASH, LOCK_A);
    await expect(token.connect(bridge).mint(alice.address, "asset1", DATA_HASH, LOCK_A))
      .to.be.revertedWithCustomError(token, "LockAlreadyProcessed");
    await expect(token.connect(bridge).mint(alice.address, "asset1", DATA_HASH, LOCK_B))
      .to.be.revertedWithCustomError(token, "ERC721InvalidSender");
  });

  it("devolução: escrow pelo dono, queima pela ponte", async function () {
    const { token, tokenId, bridge, alice, bob } = await deploy();
    await token.connect(bridge).mint(alice.address, "asset1", DATA_HASH, LOCK_A);

    await expect(token.connect(bob).requestReturn(tokenId))
      .to.be.revertedWithCustomError(token, "NotTokenOwner");
    await expect(token.connect(bridge).burn(tokenId))
      .to.be.revertedWithCustomError(token, "NotInEscrow");

    await expect(token.connect(alice).requestReturn(tokenId))
      .to.emit(token, "ReturnRequested")
      .withArgs(tokenId, "asset1", alice.address, LOCK_A);
    expect(await token.ownerOf(tokenId)).to.equal(await token.getAddress());

    await expect(token.connect(bridge).burn(tokenId))
      .to.emit(token, "Burned")
      .withArgs(tokenId, "asset1", LOCK_A);
    await expect(token.ownerOf(tokenId)).to.be.revertedWithCustomError(token, "ERC721NonexistentToken");
  });

  it("permite nova travessia do mesmo ativo com um novo bloqueio", async function () {
    const { token, tokenId, bridge, alice } = await deploy();
    await token.connect(bridge).mint(alice.address, "asset1", DATA_HASH, LOCK_A);
    await token.connect(alice).requestReturn(tokenId);
    await token.connect(bridge).burn(tokenId);

    await expect(token.connect(bridge).mint(alice.address, "asset1", DATA_HASH, LOCK_A))
      .to.be.revertedWithCustomError(token, "LockAlreadyProcessed");
    await token.connect(bridge).mint(alice.address, "asset1", DATA_HASH, LOCK_B);
    expect((await token.origin(tokenId)).lockRef).to.equal(LOCK_B);
  });
});
