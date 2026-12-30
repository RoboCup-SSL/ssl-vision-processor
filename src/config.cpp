#include "config.h"
#include "driver/cameradriver.h"
#include "rtpstreamer.h"
#include "vision/ssl_vp_config.pb.h"


SSL_VPConfig config;

std::vector<Eigen::Vector2f> lineCorners;

Eigen::Vector3i liveOrange;
Eigen::Vector3i liveField;
Eigen::Vector3i liveYellow;
Eigen::Vector3i liveBlue;
Eigen::Vector3i liveGreen;
Eigen::Vector3i livePink;
Eigen::Vector3i liveFieldLineColor;

static std::map<std::string, float> botHeights;

float yellowBotHeight = DEFAULT_BOT_HEIGHT;
float blueBotHeight = DEFAULT_BOT_HEIGHT;


static void set_color(VPColor* color, int r, int g, int b) {
    color->mutable_reference()->set_red(r);
    color->mutable_reference()->set_green(g);
    color->mutable_reference()->set_blue(b);
    color->mutable_live()->CopyFrom(color->reference());
}

void init_config(const std::string& configPath) {
	char host[256];
	gethostname(host, 256);
    config.set_instance(host);

    set_color(config.mutable_color()->mutable_orange(), 192, 128, 64);
    set_color(config.mutable_color()->mutable_field(), 128, 128, 128);
    set_color(config.mutable_color()->mutable_yellow(), 255, 128, 0);
    set_color(config.mutable_color()->mutable_blue(), 0, 128, 255);
    set_color(config.mutable_color()->mutable_green(), 0, 255, 128);
    set_color(config.mutable_color()->mutable_pink(), 255, 0, 128);

    liveFieldLineColor = eigen_from_color(config.color().field().live());
    apply_color_update();
}

static bool compareRepeatedFields(const google::protobuf::RepeatedPtrField<Vector2>& field1, const google::protobuf::RepeatedPtrField<Vector2>& field2) {
    if (field1.size() != field2.size())
        return false;

    for (int i = 0; i < field1.size(); i++) {
        if (field1[i].x() != field2[i].x() || field1[i].y() != field2[i].y())
            return false;
    }

    return true;
}

static void update_bot_heights(Resources& r, const SSL_VPConfig& received) {
    for (const auto& height : received.robot_heights()) {
        (*config.mutable_robot_heights())[height.first] = height.second;
    }

    yellowBotHeight = config.robot_heights().contains(r.gcSocket->yellowTeamName) ? config.robot_heights().at(r.gcSocket->yellowTeamName) : DEFAULT_BOT_HEIGHT;
    blueBotHeight = config.robot_heights().contains(r.gcSocket->blueTeamName) ? config.robot_heights().at(r.gcSocket->blueTeamName) : DEFAULT_BOT_HEIGHT;
}

static void update_geometry_config(Resources& r, const SSL_VPConfigGeometry* geom_config) {
    bool resetGeometry = false;
    if(geom_config->has_camera_amount() && geom_config->camera_amount() != config.geometry().camera_amount()) {
        config.mutable_geometry()->set_camera_amount(geom_config->camera_amount());
        resetGeometry = true;
    }

    if(geom_config->has_camera_height() && geom_config->camera_height() != config.geometry().camera_height()) {
        config.mutable_geometry()->set_camera_height(geom_config->camera_height());
        resetGeometry = true;
    }

    if(!geom_config->line_corners().empty() && compareRepeatedFields(geom_config->line_corners(), config.geometry().line_corners())) {
        config.mutable_geometry()->mutable_line_corners()->CopyFrom(geom_config->line_corners());
        resetGeometry = true;
    }

    if(geom_config->has_refinement() && geom_config->refinement() != config.geometry().refinement()) {
        config.mutable_geometry()->set_refinement(geom_config->refinement());
        resetGeometry = true;
    }

    if(!resetGeometry)
        return;

    r.perspective->geometryVersion = 0; // Recalibrate on change
}

static void update_network_config(Resources& r, const SSL_VPConfigNetwork* net_config) {
    bool updateGC = false;
    if(net_config->has_gc_ip() && net_config->gc_ip() != config.network().gc_ip()) {
        config.mutable_network()->set_gc_ip(net_config->gc_ip());
        updateGC = true;
    }

    if(net_config->has_gc_port() && net_config->gc_port() != config.network().gc_port()) {
        config.mutable_network()->set_gc_port(net_config->gc_port());
        updateGC = true;
    }

    if(updateGC) {
        r.gcSocket->close();
        r.gcSocket->open(config.network().gc_ip(), config.network().gc_port());
    }

    if(net_config->has_vision_ip() && net_config->vision_ip() != config.network().vision_ip()) {
        config.mutable_network()->set_vision_ip(net_config->vision_ip());
        r.socket->close();
        r.socket->open(config.network().vision_ip(), 10006);
    }
}

void apply_received_config(Resources& r) {
    SSL_VPConfig received = r.socket->getReceivedConfig();

    if(received.has_camera_id())
        config.set_camera_id(received.camera_id());

    //TODO multiple instance differentiation
    //TODO dynamic vision port

    update_bot_heights(r, received);
    update_camera_config(&received.camera());
    update_geometry_config(r, &received.geometry());
    config.mutable_thresholds()->MergeFrom(received.thresholds());
    config.mutable_color()->MergeFrom(received.color());
    apply_color_update();
    update_network_config(r, &received.network());
    rtpStreamer.updateConfig(received.stream());
}

Color color_from_eigen(const Eigen::Vector3i& eigen) {
    Color color;
    color.set_red(eigen[0]);
    color.set_green(eigen[1]);
    color.set_blue(eigen[2]);
    return color;
}

Eigen::Vector3i eigen_from_color(const Color& color) {
    return Eigen::Vector3i(color.red(), color.green(), color.blue());
}

void apply_color_update() {
    liveOrange = eigen_from_color(config.color().orange().live());
    liveField = eigen_from_color(config.color().orange().live());
    liveYellow = eigen_from_color(config.color().orange().live());
    liveBlue = eigen_from_color(config.color().orange().live());
    liveGreen = eigen_from_color(config.color().orange().live());
    livePink = eigen_from_color(config.color().orange().live());
}
