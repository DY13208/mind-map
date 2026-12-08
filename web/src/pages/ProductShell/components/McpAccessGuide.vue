<template>
  <el-dialog :visible="visible" title="WorkBuddy 接入 WCPD" width="min(1180px,94vw)" top="5vh" :append-to-body="true" custom-class="mcpGuideDialog" @update:visible="$emit('update:visible',$event)" @open="step=0">
    <div class="mcpGuideIntro"><span>图文接入指南</span><p>推荐先在接入页点击「用 WorkBuddy 自动配置」，发送配置任务并确认授权。需要手动添加时，可按下方截图操作。</p></div>
    <div class="mcpGuideLayout">
      <nav class="mcpGuideSteps" aria-label="接入步骤"><button v-for="(item,index) in steps" :key="item.title" :aria-current="step===index?'step':null" @click="step=index"><span>{{ index+1 }}</span><div><strong>{{ item.title }}</strong><small>{{ item.caption }}</small></div><i v-if="index<step" class="el-icon-check" /></button></nav>
      <section class="mcpGuideContent" :aria-label="steps[step].title">
        <div class="mcpGuideStepHeading"><span>STEP 0{{ step+1 }}</span><h2>{{ steps[step].title }}</h2></div>
        <template v-if="step===0"><p>在 WorkBuddy 左侧点击 <strong>专家·技能·连接器 → 连接器</strong>，再点击页面右上角的 <strong>自定义连接器</strong>。</p><el-image class="mcpGuideShot" :src="shots.connectors" :preview-src-list="[shots.connectors]" fit="contain" alt="点击连接器，再点击右上角自定义连接器" /><p class="mcpGuideNote">点击图片可放大查看红色箭头标注。</p></template>
        <template v-else-if="step===1"><p>弹出 <strong>MCP 服务管理</strong> 窗口后，点击右上角的 <strong>＋ 添加 MCP</strong>，进入配置编辑器。</p><el-image class="mcpGuideShot" :src="shots.add" :preview-src-list="[shots.add]" fit="contain" alt="MCP 服务管理窗口中点击添加 MCP" /></template>
        <template v-else-if="step===2">
          <ol class="mcpGuideInstructions"><li>将配置编辑器滚动到最底部，找到最后一个已有服务结束的 <code>}</code>。</li><li>将光标放在它后面、文件最后两层 <code>}</code> 前面，点击下方按钮并粘贴。</li><li>追加片段<strong>已带开头的逗号，已去掉最外层的一对大括号</strong>，不用再手动加逗号或删除大括号。如果原位置已有尾逗号，先删除它，避免出现两个逗号。</li></ol>
          <div class="mcpGuideCopy"><el-button type="primary" size="small" icon="el-icon-document-copy" :loading="copying" :disabled="!canCopy" @click="$emit('copy','append')">复制配置</el-button><el-button size="small" :loading="copying" :disabled="!canCopy" @click="$emit('copy','full')">首次接入：复制完整配置</el-button><small>复制使用当前用户凭证；下方演示仅含占位符。</small></div>
          <el-image class="mcpGuideShot mcpGuideShotEditor" :src="shots.edit" :preview-src-list="[shots.edit]" fit="contain" alt="原操作截图：滚动到配置最底部，在最后两层大括号前追加 MCP；令牌已遮盖" />
          <p class="mcpGuideWarning">不要删除原文件最后的两个 <code>}</code>。原来需要删除的是“复制文本”最外层的 <code>{ }</code>，新版复制按钮已处理好。</p>
          <p class="mcpGuideNote">如果 <code>mcpServers</code> 还是空对象，请使用“复制完整配置”，替换空白配置；不要向空对象粘贴以逗号开头的追加片段。已有其他设置时，请保留它们。</p>
          <p class="mcpGuideNote">若已配置旧名称 <code>mind-map</code> / <code>mind-map-wiki</code>，将原条目改名为 <code>wcpd</code> / <code>wcpd-wiki</code> 并更新配置即可，避免重复添加。</p>
        </template>
        <template v-else-if="step===3">
          <p>粘贴后点击右上角 <strong>保存</strong>。确认保存成功、没有 JSON 格式报错后，再点击 <strong>返回 MCP 列表</strong>。</p>
          <el-image class="mcpGuideShot" :src="shots.save" :preview-src-list="[shots.save]" fit="contain" alt="原操作截图：点击保存，保存成功后返回 MCP 列表；令牌已遮盖" />
          <ul class="mcpGuideInstructions"><li>出现格式错误时，检查是否多了一对 <code>{ }</code>、是否漏了逗号或出现了 <code>,,</code>。</li><li>三项服务应与原有服务处于同一级，都位于 <code>mcpServers</code> 中。</li></ul>
        </template>
        <template v-else>
          <p>返回列表后，找到 <strong>wcpd</strong>，首次接入时先点击 <strong>信任</strong>，再开启右侧开关，等待开关变绿、工具加载完成。知识库服务也按相同步骤开启。</p>
          <el-image class="mcpGuideShot" :src="shots.enable" :preview-src-list="[shots.enable]" fit="contain" alt="原操作截图：信任 MCP 后开启右侧开关，等待开关变绿" /><p class="mcpGuideNote">素材截图中的旧名称 <code>mind-map</code> 对应现在的 <code>wcpd</code>，<code>mind-map-wiki</code> 对应 <code>wcpd-wiki</code>。</p>
          <div class="mcpGuideTrustFlow"><article v-for="name in serverNames" :key="name"><div class="mcpGuideServiceIcon">{{ name==='file-kb'?'F':'W' }}</div><div><strong>{{ name }}</strong><small>① 首次接入：点击「信任」</small><small>② 开启开关 → 等待连接成功</small></div><span class="mcpGuideGreenSwitch"><i /></span></article></div>
          <p class="mcpGuideNote">绿色开关表示已开启；确认没有连接错误，并看到工具已加载，才算接入完成。</p>

        </template>
      </section>
    </div>
    <div slot="footer" class="mcpGuideFooter"><span>{{ step+1 }} / {{ steps.length }}</span><el-button size="small" :disabled="step===0" @click="step--">上一步</el-button><el-button v-if="step<steps.length-1" size="small" type="primary" @click="step++">下一步</el-button><el-button v-else size="small" type="primary" @click="$emit('update:visible',false)">完成</el-button></div>
  </el-dialog>
</template>
<script>
import connectors from '@/assets/mcp-guide/workbuddy-connectors.png'
import add from '@/assets/mcp-guide/workbuddy-add-mcp.png'
import enable from '@/assets/mcp-guide/workbuddy-enable.png'
import edit from '@/assets/mcp-guide/workbuddy-edit.png'
import save from '@/assets/mcp-guide/workbuddy-save.png'
import mcpNames from '../../../../../simple-mind-map/shared/mcpNames'
const steps = [
  { title: '打开自定义连接器', caption: '进入连接器页面' },
  { title: '点击添加 MCP', caption: '打开配置编辑器' },
  { title: '追加 WCPD 配置', caption: '定位最后两层大括号前' },
  { title: '保存并返回列表', caption: '确认配置保存成功' },
  { title: '信任并开启服务', caption: '等待开关变绿、工具加载' }
]
export default {
  props: { visible: Boolean, copying: Boolean, canCopy: Boolean, mcpUrl: String, wikiUrl: String, kbUrl: String, includeWiki: Boolean, includeFileKb: Boolean },
  data: () => ({ step: 0, shots: { connectors, add, edit, save, enable }, steps }),
  computed: {
    demoServers() {
      const entry = (url, token) => ({ type: 'http', url, disabled: false, headers: { Authorization: 'Bearer ' + token } })
      const servers = { [mcpNames.mindMap]: entry(this.mcpUrl, 'YOUR_PERSONAL_TOKEN') }
      if (this.includeWiki) servers[mcpNames.wiki] = entry(this.wikiUrl, 'YOUR_WIKI_TOKEN')
      if (this.includeFileKb) servers[mcpNames.fileKb] = entry(this.kbUrl, 'YOUR_FILE_KB_TOKEN')
      return servers
    },
    serverNames() { return Object.keys(this.demoServers) }

  }
}
</script>
<style>
.mcpGuideDialog{border-radius:20px!important;overflow:hidden;background:#fff!important;color:#25312f!important;box-shadow:0 30px 100px #0003!important}.mcpGuideDialog .el-dialog__header{padding:25px 30px 8px}.mcpGuideDialog .el-dialog__title{font-size:23px;font-weight:700;color:#192b27}.mcpGuideDialog .el-dialog__body{padding:10px 30px 20px;color:#45534e;max-height:76vh;overflow:auto}.mcpGuideDialog .el-dialog__footer{padding:16px 30px;border-top:1px solid #e8eeeb}.mcpGuideIntro{margin-bottom:22px;display:flex;align-items:center;gap:12px}.mcpGuideIntro>span{background:#e8f4ef;color:#167458;font-size:11px;padding:5px 9px;border-radius:6px;white-space:nowrap}.mcpGuideIntro p{margin:0;color:#7a8782;font-size:13px}.mcpGuideLayout{display:grid;grid-template-columns:212px minmax(0,1fr);gap:28px}.mcpGuideSteps{display:flex;flex-direction:column;gap:8px}.mcpGuideSteps button{border:1px solid transparent;display:flex;gap:10px;align-items:center;padding:14px 10px;background:#f7f9f8;color:#7c8983;cursor:pointer;text-align:left;border-radius:10px}.mcpGuideSteps button[aria-current=step]{background:#ebf6f0;border-color:#a5d7bd;color:#167457}.mcpGuideSteps button>span{display:grid;place-items:center;border:1px solid #d4dfd8;width:27px;height:27px;border-radius:50%;flex-shrink:0;font-size:12px}.mcpGuideSteps strong{font-size:12px;display:block}.mcpGuideSteps small{font-size:10px;display:block;margin-top:5px;font-weight:400}.mcpGuideSteps i{margin-left:auto}.mcpGuideContent{min-width:0;min-height:440px}.mcpGuideStepHeading>span{font-size:11px;letter-spacing:.13em;color:#29816a}.mcpGuideStepHeading h2{margin:8px 0 15px;font-size:22px;color:#203c31}.mcpGuideContent p,.mcpGuideInstructions{font-size:13px;line-height:1.9}.mcpGuideContent code{background:#f0f4f1;color:#246f55;border-radius:4px;padding:1px 5px}.mcpGuideInstructions{padding-left:20px;margin:14px 0}.mcpGuideInstructions li+li{margin-top:8px}.mcpGuideShot{display:block;width:100%;margin-top:16px;border:1px solid #e3eae6;border-radius:12px;overflow:hidden;background:#f5f7f6}.mcpGuideShot img{display:block;width:100%;height:auto;max-height:480px;object-fit:contain}.mcpGuideShotEditor img{max-height:380px}.mcpGuideNote{font-size:12px!important;color:#7d8883}.mcpGuideCopy{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:15px 0}.mcpGuideCopy .el-button+.el-button{margin-left:0}.mcpGuideCopy small{font-size:11px;color:#8b948f;flex-basis:100%}.mcpGuideEditor{border:1px solid #dce6df;border-radius:12px;overflow:hidden;margin-top:18px}.mcpGuideEditorBar{background:#f3f6f4;padding:11px 16px;display:flex;justify-content:space-between;color:#859087;font-size:11px}.mcpGuideEditorBar span:first-child{color:#35483c;font-weight:600}.mcpGuideEditorLines{max-height:330px;overflow:auto;padding:12px 0;background:#fbfcfb}.mcpGuideEditorLines>div{display:flex;align-items:baseline;min-height:22px;white-space:pre;font:11px/22px Consolas,monospace}.mcpGuideEditorLines>div>span{display:inline-block;min-width:38px;text-align:right;padding-right:15px;box-sizing:border-box;position:sticky;left:0;background:#fbfcfb;color:#a3afa5}.mcpGuideEditorLines code{background:none;padding:0;color:#46614b;flex-shrink:0}.mcpGuideEditorLines .added{background:#ecf7ed}.mcpGuideEditorLines .closing{background:#fff0e4;border-left:3px solid #ef9344}.mcpGuideEditorLines b{margin-left:18px;color:#b16923;font-size:10px;padding-right:12px}.mcpGuideWarning{padding:12px 14px;background:#fff6e9;color:#996821;border-radius:8px;font-size:12px!important}.mcpGuideSaveDemo{border:1px solid #dee7e1;border-radius:12px;overflow:hidden;margin:20px 0;background:#fbfcfb}.mcpGuideMockTitle{padding:18px 20px;background:#fff}.mcpGuideMockTitle strong{display:block;font-size:15px}.mcpGuideMockTitle span{display:block;color:#909990;font-size:10px;margin-top:5px}.mcpGuideMockActions{display:flex;gap:12px;align-items:center;padding:16px;border-top:1px solid #e7ece7;border-bottom:1px solid #e7ece7;background:#fff}.mcpGuideMockActions .return{color:#187b59;border:2px solid #2e9a70;border-radius:6px;padding:9px;font-size:12px}.mcpGuideMockActions .saved{margin-left:auto;color:#21875f;font-size:12px}.mcpGuideMockActions .save{color:#fff;background:#17775b;border-radius:6px;padding:11px 20px;font-size:12px}.mcpGuideSaveDemo pre{padding:18px;margin:0;font:11px/1.7 Consolas,monospace;max-height:260px;overflow:auto;color:#58705d}.mcpGuideSavedNotice{background:#eaf6ee;color:#2b8050;text-align:center;padding:14px;font-size:12px}.mcpGuideTrustFlow{border:1px solid #e0e9e3;border-radius:12px;overflow:hidden;margin:22px 0}.mcpGuideTrustFlow article{display:flex;align-items:center;gap:15px;padding:20px;border-bottom:1px solid #ebefec}.mcpGuideTrustFlow article:last-child{border:0}.mcpGuideServiceIcon{width:38px;height:38px;border-radius:10px;background:#e6f4ec;color:#207c56;display:grid;place-items:center;font-size:18px;font-weight:700}.mcpGuideTrustFlow strong{font-size:14px}.mcpGuideTrustFlow small{display:block;color:#7e8c81;margin-top:5px;font-size:11px}.mcpGuideGreenSwitch{width:37px;height:21px;border-radius:12px;background:#13bd68;margin-left:auto;flex-shrink:0}.mcpGuideGreenSwitch i{display:block;width:17px;height:17px;border-radius:50%;background:#fff;margin:2px 2px 2px auto}.mcpGuideOriginal{font-size:12px;color:#77847a}.mcpGuideOriginal summary{cursor:pointer}.mcpGuideFooter{display:flex;justify-content:flex-end;align-items:center;gap:10px}.mcpGuideFooter>span{margin-right:auto;color:#95a096;font-size:12px}.mcpGuideFooter .el-button+.el-button{margin-left:0}
@media(max-width:760px){.mcpGuideDialog .el-dialog__header{padding:20px 18px 8px}.mcpGuideDialog .el-dialog__title{font-size:20px}.mcpGuideDialog .el-dialog__body{padding:8px 18px 18px}.mcpGuideDialog .el-dialog__footer{padding:14px 18px}.mcpGuideLayout{grid-template-columns:1fr;gap:18px}.mcpGuideSteps{flex-direction:row;overflow-x:auto;gap:6px}.mcpGuideSteps button{padding:9px;flex-shrink:0}.mcpGuideSteps small{display:none}.mcpGuideSteps strong{font-size:11px}.mcpGuideSteps button>span{width:22px;height:22px}.mcpGuideSteps button:not([aria-current=step])>div{display:none}.mcpGuideContent{min-height:300px}.mcpGuideIntro{flex-wrap:wrap;gap:5px}.mcpGuideIntro p{font-size:12px}.mcpGuideStepHeading h2{font-size:19px}.mcpGuideMockActions{gap:6px;padding:12px}.mcpGuideMockActions .saved{font-size:10px}.mcpGuideMockActions .return{font-size:10px}.mcpGuideMockActions .save{padding:10px;font-size:11px}}
</style>
